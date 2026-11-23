import type { Order } from '@/lib/db/schema'
import { createTelegramClient } from '@/lib/telegram/client'
import { escapeHtml } from '@/lib/telegram/monitor'
import { listTelegramRecipients } from '@/lib/telegram/recipients'
import { MAIN_WORKSPACE, workspaceDb } from '@/lib/workspaces'
import { paymentMethod } from './methods'
import { refreshOrder } from './orders'

/** Orders live in the main workspace's database (the owner's). */
export const ordersDb = () => workspaceDb(MAIN_WORKSPACE)

/**
 * Public address of this site, for the gateways' webhook URLs: CHECKOUT_BASE_URL when set,
 * else the domain the buyer opened (behind Caddy/Coolify it arrives in x-forwarded-*).
 */
export function siteBaseUrl(req: Request): string {
  if (process.env.CHECKOUT_BASE_URL) return process.env.CHECKOUT_BASE_URL.replace(/\/+$/, '')
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? new URL(req.url).host).split(',')[0].trim()
  const proto = (req.headers.get('x-forwarded-proto') ?? new URL(req.url).protocol.replace(':', '')).split(',')[0].trim()
  return `${proto}://${host}`
}

/** Tells the owner on Telegram (when the bot is set up) that an order was paid. */
async function notifyPaid(order: Order): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) return
  const tg = createTelegramClient(token)
  const text = [
    '💰 <b>Pembayaran masuk</b>',
    `Order: ${escapeHtml(order.code)}`,
    `Total: Rp ${order.amount.toLocaleString('id-ID')} (${escapeHtml(paymentMethod(order.method)?.label ?? order.method)})`,
    `Nama: ${escapeHtml(order.name)}`,
    `Email: ${escapeHtml(order.email)}`,
    `WhatsApp: ${escapeHtml(order.phone)}`,
  ].join('\n')
  for (const r of listTelegramRecipients(ordersDb())) {
    await tg.sendMessage(r.chatId, text).catch((err) => console.error('Telegram order notice failed:', err))
  }
}

/** Re-checks an order with its gateway and notifies the owner when it turns paid. */
export function refreshAndNotify(order: Order): Promise<Order> {
  return refreshOrder(ordersDb(), order, { onPaid: notifyPaid })
}
