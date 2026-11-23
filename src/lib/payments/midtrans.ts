import { createHash, timingSafeEqual } from 'node:crypto'
import type { GatewayStatus } from './ipaymu'
import type { PaymentMethodId } from './methods'

/** Midtrans Core API (https://docs.midtrans.com): QRIS, bank VAs and Mandiri Bill Payment. */
export type MidtransConfig = { serverKey: string; production: boolean }

export function midtransConfig(env: NodeJS.ProcessEnv = process.env): MidtransConfig | null {
  if (!env.MIDTRANS_SERVER_KEY) return null
  return { serverKey: env.MIDTRANS_SERVER_KEY.trim(), production: env.MIDTRANS_PRODUCTION === 'true' }
}

const baseUrl = (c: MidtransConfig) => (c.production ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com')
const authHeader = (c: MidtransConfig) => `Basic ${Buffer.from(`${c.serverKey}:`).toString('base64')}`

type ChargeResponse = {
  status_code?: string
  status_message?: string
  transaction_id?: string
  transaction_status?: string
  expiry_time?: string
  va_numbers?: { bank: string; va_number: string }[]
  permata_va_number?: string
  bill_key?: string
  biller_code?: string
  qr_string?: string
}

/** The request body for one payment method. */
export function chargePayload(method: Exclude<PaymentMethodId, 'bca'>, order: { code: string; name: string; email: string; phone: string; amount: number; product: string }) {
  const base = {
    transaction_details: { order_id: order.code, gross_amount: order.amount },
    item_details: [{ id: 'bot-pencari-buyer', name: order.product.slice(0, 50), price: order.amount, quantity: 1 }],
    customer_details: { first_name: order.name.slice(0, 255), email: order.email, phone: order.phone },
    custom_expiry: { expiry_duration: 24, unit: 'hour' },
  }
  if (method === 'qris') return { ...base, payment_type: 'qris', qris: { acquirer: 'gopay' } }
  if (method === 'mandiri') return { ...base, payment_type: 'echannel', echannel: { bill_info1: 'Pembelian', bill_info2: order.product.slice(0, 30) } }
  if (method === 'permata') return { ...base, payment_type: 'permata' }
  return { ...base, payment_type: 'bank_transfer', bank_transfer: { bank: method } }
}

export type MidtransCharge = {
  transactionId: string
  payNumber: string | null
  billerCode: string | null
  qrString: string | null
  expiresAt: Date | null
}

/** "2026-11-24 15:30:00" (Jakarta time) → Date. */
function jakartaDate(text: string | undefined): Date | null {
  if (!text) return null
  const d = new Date(`${text.replace(' ', 'T')}+07:00`)
  return Number.isNaN(d.getTime()) ? null : d
}

export async function midtransCharge(
  c: MidtransConfig,
  method: Exclude<PaymentMethodId, 'bca'>,
  order: { code: string; name: string; email: string; phone: string; amount: number; product: string },
  notifyUrl: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<MidtransCharge> {
  const res = await fetchImpl(`${baseUrl(c)}/v2/charge`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: authHeader(c),
      // Notifications for this order go to our webhook, whatever the dashboard says.
      'X-Override-Notification': notifyUrl,
    },
    body: JSON.stringify(chargePayload(method, order)),
  })
  const data = (await res.json().catch(() => ({}))) as ChargeResponse
  if (!data.transaction_id || !['200', '201'].includes(String(data.status_code))) {
    throw new Error(`Midtrans: ${data.status_message || `HTTP ${res.status}`}`)
  }
  return {
    transactionId: data.transaction_id,
    payNumber: data.va_numbers?.[0]?.va_number ?? data.permata_va_number ?? data.bill_key ?? null,
    billerCode: data.biller_code ?? null,
    qrString: data.qr_string ?? null,
    expiresAt: jakartaDate(data.expiry_time),
  }
}

export function mapMidtransStatus(transactionStatus: string | undefined, fraudStatus?: string): GatewayStatus {
  switch (transactionStatus) {
    case 'settlement':
      return 'paid'
    case 'capture':
      return fraudStatus === 'accept' || !fraudStatus ? 'paid' : 'pending'
    case 'expire':
      return 'expired'
    case 'cancel':
    case 'deny':
    case 'failure':
      return 'failed'
    default:
      return 'pending'
  }
}

/** Asks Midtrans for the order's current status. */
export async function midtransStatus(c: MidtransConfig, orderCode: string, fetchImpl: typeof fetch = globalThis.fetch): Promise<GatewayStatus> {
  const res = await fetchImpl(`${baseUrl(c)}/v2/${encodeURIComponent(orderCode)}/status`, {
    headers: { Accept: 'application/json', Authorization: authHeader(c) },
  })
  const data = (await res.json().catch(() => ({}))) as { transaction_status?: string; fraud_status?: string; status_code?: string }
  if (!data.transaction_status) throw new Error(`Midtrans status: HTTP ${res.status}`)
  return mapMidtransStatus(data.transaction_status, data.fraud_status)
}

/** A notification is genuine when signature_key = sha512(order_id + status_code + gross_amount + server key). */
export function verifyMidtransSignature(
  n: { order_id?: string; status_code?: string; gross_amount?: string; signature_key?: string },
  c: MidtransConfig,
): boolean {
  if (!n.order_id || !n.status_code || !n.gross_amount || !n.signature_key) return false
  const expected = createHash('sha512').update(`${n.order_id}${n.status_code}${n.gross_amount}${c.serverKey}`).digest('hex')
  const a = Buffer.from(expected)
  const b = Buffer.from(n.signature_key)
  return a.length === b.length && timingSafeEqual(a, b)
}
