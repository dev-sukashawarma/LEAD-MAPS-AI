import { randomUUID } from 'node:crypto'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { buildTemplateParams } from '@/lib/campaigns/repo'
import type { Db } from '@/lib/db/client'
import { conversations, leads, outbox, type Campaign, type Conversation, type Lead, type OutboxItem } from '@/lib/db/schema'
import { renderTemplate, type CampaignTemplate } from '@/lib/sendwia/templates'
import { getSettings } from '@/lib/settings/repo'
import { ChatgercepError, type ChatgercepApi } from './client'
import { answersFor, chatgercepApi, noteChatgercepError } from './connection'

/** While the owner has taken a chat over; ChatGercep accepts at most a day. */
const TAKEOVER_PAUSE_MIN = 1440
/** After one manual reply, so ChatGercep does not talk over it. */
const MANUAL_REPLY_PAUSE_MIN = 60

const digits = (phone: string | null | undefined) => (phone ?? '').replace(/\D/g, '')

/** At most `max` characters, without half an emoji at the end (ChatGercep's database refuses one). */
function clip(text: string | null | undefined, max: number): string {
  return (text ?? '').replaceAll('\0', '').trim().slice(0, max).toWellFormed().replace(/\uFFFD$/, '')
}

export type Opener = { item: OutboxItem; campaign: Campaign; template: CampaignTemplate; lead: Lead }

/**
 * Tells ChatGercep which opener this lead is about to get, so it understands even a bare "boleh" seconds later.
 * Repeated before every try: that costs nothing there and proves that ChatGercep can answer right now.
 */
export async function registerOpener(db: Db, { item, campaign, template, lead }: Opener): Promise<void> {
  const settings = getSettings(db)
  const handoffId = item.handoffId ?? randomUUID()
  // Saved first: when the answer gets lost, the next try must not look like another opener.
  if (item.handoffId === null || item.handoffState !== 'registered') {
    db.update(outbox).set({ handoffId, handoffState: 'registered' }).where(eq(outbox.id, item.id)).run()
  }
  const kota = clip(lead.city, 80)
  const kategori = clip(lead.category, 80)
  const arahan = clip(campaign.instructions, 1200) || clip(settings.aiInstructions, 1200)
  await chatgercepApi(settings)?.register({
    id: handoffId,
    telepon: digits(lead.phoneE164),
    teks: clip(renderTemplate(template, buildTemplateParams(campaign.variableMap, lead)), 2000),
    usaha: clip(lead.name, 120) || '-',
    ...(kota ? { kota } : {}),
    ...(kategori ? { kategori } : {}),
    isian: campaign.variableMap.flatMap((v) => ('text' in v && clip(v.text, 300) ? [clip(v.text, 300)] : [])).slice(0, 8),
    ...(arahan ? { arahan } : {}),
  })
  noteChatgercepError(db, null, settings)
}

/** Still to be sent? The owner may have paused, or the lead asked to stop, while ChatGercep was answering. */
export function openerStillDue(db: Db, itemId: number, fromPhone: string | null): boolean {
  const s = getSettings(db)
  if (s.globalPause || s.aiStopped || !answersFor(s, fromPhone)) return false
  return Boolean(
    db
      .select({ id: outbox.id })
      .from(outbox)
      .innerJoin(leads, eq(outbox.leadId, leads.id))
      .where(and(eq(outbox.id, itemId), inArray(outbox.status, ['pending', 'sending']), eq(leads.status, 'active')))
      .get(),
  )
}

/** For an opener that failed for good. Not when an earlier try may have arrived: that lead can still answer it. */
export function withdrawal(item: OutboxItem): Partial<Pick<OutboxItem, 'handoffState'>> {
  return item.handoffState === 'registered' && item.idempotencyKey === null ? { handoffState: 'cancel' } : {}
}

const DELIVERIES_PER_CALL = 5
const DELIVERY_RETRY_MS = 30_000
const nextDeliveryAt = new WeakMap<Db, number>()

/** Tells ChatGercep what became of the openers it knows; repeated until ChatGercep has accepted it. */
export async function deliverHandoffs(db: Db, now: Date = new Date()): Promise<number> {
  if ((nextDeliveryAt.get(db) ?? 0) > now.getTime()) return 0
  const open = db
    .select({ id: outbox.id, handoffId: outbox.handoffId, state: outbox.handoffState, sentAt: outbox.sentAt, waMessageId: outbox.waMessageId })
    .from(outbox)
    .where(inArray(outbox.handoffState, ['confirm', 'cancel']))
    .orderBy(asc(outbox.id))
    .limit(DELIVERIES_PER_CALL)
    .all()
  if (open.length === 0) return 0

  let delivered = 0
  for (const row of open) {
    // Only when nothing changed meanwhile: Meta may refuse an opener while its confirmation is on the way.
    const finish = (state: 'confirmed' | 'cancelled' | 'dropped') =>
      db.update(outbox).set({ handoffState: state }).where(and(eq(outbox.id, row.id), eq(outbox.handoffState, row.state!))).run()
    try {
      const api = chatgercepApi(getSettings(db))
      if (!api) return delivered // disconnected: kept for when it is connected again
      if (row.state === 'confirm') await api.confirm(row.handoffId!, row.sentAt ?? now, row.waMessageId)
      else await api.cancel(row.handoffId!)
      finish(row.state === 'confirm' ? 'confirmed' : 'cancelled')
      delivered++
    } catch (err) {
      if (!(err instanceof ChatgercepError)) throw err
      if (err.rejected) {
        console.error(`ChatGercep refuses the news about opener ${row.id}: ${err.message}`)
        finish('dropped')
        continue
      }
      noteChatgercepError(db, err.message)
      nextDeliveryAt.set(db, now.getTime() + DELIVERY_RETRY_MS)
      if (err.code !== 'galat_server') return delivered // the others would fail the same way
    }
  }
  return delivered
}

type Chat = Pick<Conversation, 'waFromPhone' | 'mode'>

/** Does something to a chat at ChatGercep. Returns why that failed, or null. */
async function tellChatgercep(db: Db, chat: Chat, tell: (api: ChatgercepApi) => Promise<void>): Promise<string | null> {
  try {
    const settings = getSettings(db)
    const api = chatgercepApi(settings)
    if (!api) return 'ChatGercep tidak terhubung. Periksa CHATGERCEP_KEY (atau BUSINESS_KEYS) di server.'
    // Another number's key would pause that number's chat with this person instead.
    if (chat.waFromPhone && !answersFor(settings, chat.waFromPhone)) return `ChatGercep sekarang terhubung ke nomor lain, bukan ${chat.waFromPhone}.`
    await tell(api)
    return null
  } catch (err) {
    if (!(err instanceof ChatgercepError)) throw err
    return err.message
  }
}

/**
 * "Ambil Alih" keeps ChatGercep out of a chat it answers, "Serahkan ke AI" lets it back in. Returns why that
 * failed, or null; other chats need nothing.
 */
export async function steerChatgercep(db: Db, conversationId: number, mode: 'ai' | 'human'): Promise<string | null> {
  const chat = db
    .select({ mode: conversations.mode, waFromPhone: conversations.waFromPhone, phone: leads.phoneE164 })
    .from(conversations)
    .innerJoin(leads, eq(conversations.leadId, leads.id))
    .where(and(eq(conversations.id, conversationId), eq(conversations.handledBy, 'chatgercep')))
    .get()
  if (!chat?.phone) return null
  const phone = digits(chat.phone)
  return tellChatgercep(db, chat, (api) => (mode === 'human' ? api.pause(phone, TAKEOVER_PAUSE_MIN) : api.resume(phone)))
}

/** Keeps ChatGercep quiet around a manual reply, without shortening the pause of a chat that was taken over. */
export function pauseForManualReply(db: Db, chat: Chat, phone: string): Promise<string | null> {
  return tellChatgercep(db, chat, (api) => api.pause(digits(phone), chat.mode === 'human' ? TAKEOVER_PAUSE_MIN : MANUAL_REPLY_PAUSE_MIN))
}
