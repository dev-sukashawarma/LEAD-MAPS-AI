import { NextResponse } from 'next/server'
import { midtransConfig, verifyMidtransSignature } from '@/lib/payments/midtrans'
import { findOrder } from '@/lib/payments/orders'
import { ordersDb, refreshAndNotify } from '@/lib/payments/server'

export const dynamic = 'force-dynamic'

/**
 * Midtrans payment notification. The signature proves it came from Midtrans; the status is then
 * read back from Midtrans itself before the order changes.
 */
export async function POST(req: Request) {
  const config = midtransConfig()
  const body = (await req.json().catch(() => null)) as Record<string, string> | null
  if (!config || !body || !verifyMidtransSignature(body, config)) {
    return NextResponse.json({ error: 'invalid signature' }, { status: 401 })
  }
  const order = findOrder(ordersDb(), body.order_id)
  // Unknown order (for example a test notification from the dashboard): acknowledge, nothing to do.
  if (!order) return NextResponse.json({ ok: true })
  try {
    await refreshAndNotify(order)
  } catch (err) {
    console.error(`Midtrans notification for ${order.code} failed:`, err)
    // Not 200, so Midtrans retries later.
    return NextResponse.json({ error: 'retry' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
