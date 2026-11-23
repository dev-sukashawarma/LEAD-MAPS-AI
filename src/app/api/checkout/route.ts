import { NextResponse } from 'next/server'
import { z } from 'zod'
import { PRODUCT } from '@/app/(marketing)/sales'
import { normalizePhone, validateBuyer } from '@/lib/payments/buyer'
import { PAYMENT_METHODS, type PaymentMethodId } from '@/lib/payments/methods'
import { createOrder, PaymentConfigError, publicOrder } from '@/lib/payments/orders'
import { ordersDb, siteBaseUrl } from '@/lib/payments/server'

export const dynamic = 'force-dynamic'

const schema = z.object({
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  method: z.enum(PAYMENT_METHODS.map((m) => m.id) as [PaymentMethodId, ...PaymentMethodId[]]),
})

/** At most a few orders a minute from one address, so nobody can mass-create payment numbers. */
const recent = new Map<string, number[]>()
function tooMany(ip: string, now = Date.now()): boolean {
  const hits = (recent.get(ip) ?? []).filter((t) => now - t < 60_000)
  hits.push(now)
  recent.set(ip, hits)
  if (recent.size > 5000) recent.clear()
  return hits.length > 5
}

/** Creates an order and its payment number (VA, bill key or QRIS) for the chosen method. */
export async function POST(req: Request) {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'local'
  if (tooMany(ip)) return NextResponse.json({ error: 'Terlalu banyak percobaan. Tunggu sebentar, lalu coba lagi.' }, { status: 429 })

  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Data pesanan tidak lengkap' }, { status: 400 })
  const { method, ...fields } = parsed.data
  const errors = validateBuyer(fields)
  if (Object.keys(errors).length > 0) return NextResponse.json({ error: Object.values(errors)[0], errors }, { status: 400 })

  try {
    const order = await createOrder(ordersDb(), {
      buyer: { name: fields.name.trim(), email: fields.email.trim().toLowerCase(), phone: normalizePhone(fields.phone)! },
      method,
      product: { name: PRODUCT.name, price: PRODUCT.price },
      baseUrl: siteBaseUrl(req),
    })
    return NextResponse.json({ order: publicOrder(order) })
  } catch (err) {
    if (err instanceof PaymentConfigError) return NextResponse.json({ error: err.message }, { status: 503 })
    console.error('Checkout failed:', err)
    return NextResponse.json({ error: 'Gagal membuat pembayaran. Coba metode lain atau ulangi sebentar lagi.' }, { status: 502 })
  }
}
