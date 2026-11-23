import { NextResponse } from 'next/server'
import { findOrder, publicOrder } from '@/lib/payments/orders'
import { ordersDb, refreshAndNotify } from '@/lib/payments/server'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ code: string }> }

/** How often the payment page may make us ask the gateway again. */
const RECHECK_MS = 5000

/** The order's payment details and status; a pending order is re-checked with its gateway. */
export async function GET(_req: Request, { params }: Params) {
  const { code } = await params
  let order = findOrder(ordersDb(), code)
  if (!order) return NextResponse.json({ error: 'Pesanan tidak ditemukan' }, { status: 404 })
  if (order.status === 'pending' && (!order.checkedAt || Date.now() - order.checkedAt.getTime() > RECHECK_MS)) {
    order = await refreshAndNotify(order).catch((err) => {
      console.error(`Status check failed for ${code}:`, err)
      return order!
    })
  }
  return NextResponse.json({ order: publicOrder(order) })
}
