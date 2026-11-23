import { NextResponse } from 'next/server'
import { findOrder } from '@/lib/payments/orders'
import { ordersDb, refreshAndNotify } from '@/lib/payments/server'

export const dynamic = 'force-dynamic'

/** iPaymu sends form fields by default, or JSON when chosen in its dashboard. */
async function readFields(req: Request): Promise<Record<string, string>> {
  const type = req.headers.get('content-type') ?? ''
  if (type.includes('application/json')) return ((await req.json().catch(() => ({}))) ?? {}) as Record<string, string>
  const form = await req.formData().catch(() => null)
  return form ? Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)])) : {}
}

/**
 * iPaymu payment callback. Its fields are only a hint of which order changed: the status is read
 * back from iPaymu's API with our own key, so a forged callback cannot mark an order paid.
 */
export async function POST(req: Request) {
  const fields = await readFields(req)
  const code = fields.reference_id || fields.referenceId
  const order = code ? findOrder(ordersDb(), code) : undefined
  if (!order) return NextResponse.json({ ok: true })
  if (fields.trx_id && order.gatewayRef && fields.trx_id !== order.gatewayRef) {
    return NextResponse.json({ error: 'transaction mismatch' }, { status: 400 })
  }
  try {
    await refreshAndNotify(order)
  } catch (err) {
    console.error(`iPaymu callback for ${order.code} failed:`, err)
    return NextResponse.json({ error: 'retry' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
