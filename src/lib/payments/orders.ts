import { randomBytes } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { orders, type Order } from '@/lib/db/schema'
import { createBcaVa, ipaymuConfig, ipaymuStatus, type GatewayStatus } from './ipaymu'
import { paymentMethod, type PaymentMethodId } from './methods'
import { midtransCharge, midtransConfig, midtransStatus } from './midtrans'

export type Buyer = { name: string; email: string; phone: string }
export type Product = { name: string; price: number }

export class PaymentConfigError extends Error {}

/** BPB-K3X9Q2ZP: short, unambiguous, unique enough to be the gateway's order id. */
export function newOrderCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = randomBytes(8)
  return `BPB-${[...bytes].map((b) => alphabet[b % alphabet.length]).join('')}`
}

type Deps = { env?: NodeJS.ProcessEnv; fetch?: typeof fetch; now?: Date }

/**
 * Creates the order and asks the gateway for a payment number (VA, bill key or QRIS).
 * The price always comes from the server, never from the buyer's browser.
 */
export async function createOrder(
  db: Db,
  input: { buyer: Buyer; method: PaymentMethodId; product: Product; baseUrl: string },
  { env = process.env, fetch: fetchImpl = globalThis.fetch, now = new Date() }: Deps = {},
): Promise<Order> {
  const method = paymentMethod(input.method)
  if (!method) throw new PaymentConfigError('Metode pembayaran tidak dikenal')
  const code = newOrderCode()
  const order = { code, ...input.buyer, amount: input.product.price, product: input.product.name }

  let gateway: Partial<Order>
  if (method.gateway === 'ipaymu') {
    const config = ipaymuConfig(env)
    if (!config) throw new PaymentConfigError('Pembayaran BCA belum diaktifkan')
    const va = await createBcaVa(config, order, `${input.baseUrl}/api/payments/ipaymu`, fetchImpl)
    gateway = { gatewayRef: va.transactionId, payNumber: va.vaNumber, expiresAt: va.expiresAt }
  } else {
    const config = midtransConfig(env)
    if (!config) throw new PaymentConfigError(`Pembayaran ${method.label} belum diaktifkan`)
    const charge = await midtransCharge(config, method.id as Exclude<PaymentMethodId, 'bca'>, order, `${input.baseUrl}/api/payments/midtrans`, fetchImpl)
    gateway = {
      gatewayRef: charge.transactionId,
      payNumber: charge.payNumber,
      billerCode: charge.billerCode,
      qrString: charge.qrString,
      expiresAt: charge.expiresAt,
    }
  }

  return db
    .insert(orders)
    .values({
      code,
      ...input.buyer,
      amount: input.product.price,
      method: method.id,
      gateway: method.gateway,
      status: 'pending',
      ...gateway,
      createdAt: now,
    })
    .returning()
    .get()
}

export function findOrder(db: Db, code: string): Order | undefined {
  return db.select().from(orders).where(eq(orders.code, code)).get()
}

/** Called once, when an order turns paid (for example to notify the owner). */
export type OnPaid = (order: Order) => Promise<void> | void

/**
 * Asks the gateway for the order's status and saves it. Webhooks only trigger this: the gateway's
 * own status API is the source of truth, so a forged notification cannot mark an order paid.
 */
export async function refreshOrder(
  db: Db,
  order: Order,
  { env = process.env, fetch: fetchImpl = globalThis.fetch, now = new Date(), onPaid }: Deps & { onPaid?: OnPaid } = {},
): Promise<Order> {
  if (order.status !== 'pending') return order
  let status: GatewayStatus
  if (order.gateway === 'ipaymu') {
    const config = ipaymuConfig(env)
    if (!config || !order.gatewayRef) return order
    status = await ipaymuStatus(config, order.gatewayRef, fetchImpl)
  } else {
    const config = midtransConfig(env)
    if (!config) return order
    status = await midtransStatus(config, order.code, fetchImpl)
  }
  // A payment number that ran out is expired even before the gateway says so.
  if (status === 'pending' && order.expiresAt && order.expiresAt < now) status = 'expired'

  // Only a still-pending order changes, so a webhook and the page polling at once notify only once.
  const updated = db
    .update(orders)
    .set({ status, checkedAt: now, ...(status === 'paid' ? { paidAt: now } : {}) })
    .where(and(eq(orders.id, order.id), eq(orders.status, 'pending')))
    .returning()
    .get()
  if (!updated) return findOrder(db, order.code) ?? order
  if (updated.status === 'paid') await onPaid?.(updated)
  return updated
}

/** What the payment page may show: no internal ids. */
export function publicOrder(o: Order) {
  return {
    code: o.code,
    name: o.name,
    amount: o.amount,
    method: o.method,
    status: o.status,
    payNumber: o.payNumber,
    billerCode: o.billerCode,
    hasQr: Boolean(o.qrString),
    expiresAt: o.expiresAt?.toISOString() ?? null,
    paidAt: o.paidAt?.toISOString() ?? null,
  }
}

export type PublicOrder = ReturnType<typeof publicOrder>
