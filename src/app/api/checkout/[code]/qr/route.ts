import QRCode from 'qrcode'
import { findOrder } from '@/lib/payments/orders'
import { ordersDb } from '@/lib/payments/server'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ code: string }> }

/** The order's QRIS code as a PNG, drawn here from the payload Midtrans returned. */
export async function GET(_req: Request, { params }: Params) {
  const { code } = await params
  const order = findOrder(ordersDb(), code)
  if (!order?.qrString) return new Response('Not found', { status: 404 })
  const png = await QRCode.toBuffer(order.qrString, { margin: 2, width: 560, errorCorrectionLevel: 'M' })
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' } })
}
