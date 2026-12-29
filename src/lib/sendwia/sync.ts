import { and, eq, gte, isNotNull, like, min, notLike } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { conversations, messages, outbox, waAccounts } from '@/lib/db/schema'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { listWaAccounts } from '@/lib/wa-accounts/repo'
import { LINKED_ID_PREFIX } from '@/lib/whatsapp/echo'
import type { WaEvent } from '@/lib/whatsapp/events'
import type { SendwiaApi, SendwiaInbound } from './api'
import { inboundEvent, ownMessageEvent, statusEvent, type AccountLookup } from './events'

const DAY_MS = 24 * 60 * 60_000
/** Messages with media are listed a little late, so each look goes back this far; repeats are ignored. */
const INBOUND_OVERLAP_MS = 10 * 60_000
const MAX_INBOUND_PAGES = 50
const MAX_STATUS_PAGES = 10
/** How long a photo may be listed without its file before the message is taken as it is. */
const PHOTO_WAIT_MS = 60_000
/** Room for a difference between their clock and ours. */
const CLOCK_MARGIN_MS = 5 * 60_000

const digits = (phone: string | null | undefined) => (phone ?? '').replace(/\D/g, '')

export function accountLookup(db: Db): AccountLookup {
  const ids = new Map(listWaAccounts(db).flatMap((a) => (a.providerId ? [[a.providerId, a.id] as const] : [])))
  return (providerId) => ids.get(providerId)
}

/**
 * Copies the official (Meta) numbers of the SendWia account into wa_accounts. A number this app already
 * knew by phone keeps its row, also when it returns under another SendWia id, so its chats stay with it. Unofficial numbers are never used.
 * `uses` leaves out numbers of other businesses on the same SendWia account. Returns how many official numbers there are.
 */
export async function syncAccounts(db: Db, api: SendwiaApi, uses: (phone: string | null) => boolean = () => true): Promise<number> {
  const everyOfficial = (await api.accounts()).filter((a) => a.gateway === 'official')
  const official = everyOfficial.filter((a) => uses(a.phone_number))
  db.transaction((tx) => {
    const rows = tx.select().from(waAccounts).all()
    for (const a of official) {
      const phone = digits(a.phone_number) ? `+${digits(a.phone_number)}` : null
      const connected = a.status === 'connected'
      const patch = {
        providerId: a.id,
        phone,
        status: connected ? ('connected' as const) : ('disconnected' as const),
        error: !connected
          ? `Tidak terhubung di SendWia (${a.status})`
          : a.meta_status && a.meta_status !== 'CONNECTED'
            ? `Status di Meta: ${a.meta_status}`
            : null,
      }
      const free = (r: (typeof rows)[number]) => !r.providerId || !official.some((o) => o.id === r.providerId)
      const known = rows.find((r) => r.providerId === a.id) ?? rows.find((r) => phone && free(r) && digits(r.phone) === digits(phone))
      if (known) {
        tx.update(waAccounts).set(patch).where(eq(waAccounts.id, known.id)).run()
        known.providerId = a.id
      }
      else tx.insert(waAccounts).values({ ...patch, label: a.name?.trim().slice(0, 40) || null }).run()
    }
    for (const r of rows) {
      if (!r.providerId || official.some((a) => a.id === r.providerId)) continue
      const error = everyOfficial.some((a) => a.id === r.providerId) ? 'Nomor ini dipakai bisnis lain di aplikasi ini.' : 'Nomor ini tidak ada lagi di akun SendWia.'
      tx.update(waAccounts).set({ status: 'disconnected', error }).where(eq(waAccounts.id, r.id)).run()
    }
  })
  return official.length
}

/**
 * Reads incoming messages without a webhook: the main path where the app has no public address (localhost,
 * the desktop app) and a safety net everywhere else. Newest first, back to where the last look ended.
 */
export async function pollInbound(db: Db, api: SendwiaApi, now: Date = new Date()): Promise<number> {
  const serverNow = api.serverTime(now)
  const since = getSettings(db).sendwiaInboundSince ?? serverNow
  const oldest = since - INBOUND_OVERLAP_MS
  const at = (m: SendwiaInbound) => Date.parse(m.received_at ?? '') || serverNow

  const found: SendwiaInbound[] = []
  let cursor: string | undefined
  for (let i = 0; i < MAX_INBOUND_PAGES; i++) {
    const page = await api.inbound(cursor)
    found.push(...page.items.filter((m) => at(m) >= oldest))
    const reachedEnd = !page.nextCursor || page.items.length === 0 || page.items.some((m) => at(m) < oldest)
    if (reachedEnd) break
    if (i === MAX_INBOUND_PAGES - 1) console.error(`SendWia: more than ${found.length} new messages; the oldest ones were not read`)
    cursor = page.nextCursor!
  }

  const accounts = accountLookup(db)
  // The AI should see the photo before it answers; the next look, seconds later, has the file.
  const waitsForFile = (m: SendwiaInbound) => m.type === 'image' && !m.media_url && serverNow - at(m) < PHOTO_WAIT_MS
  const events = found
    .filter((m) => !waitsForFile(m))
    .sort((a, b) => at(a) - at(b))
    .map((m) => inboundEvent(m, accounts, now))
    .filter((e): e is WaEvent => e !== null)
  const { processed } = await handleWaEvents(db, events, now)
  updateSettings(db, { sendwiaInboundSince: Math.max(since, ...found.map(at)) })
  return processed
}

/**
 * Reads what people wrote to leads outside this app (the phone, the SendWia dashboard), which otherwise only
 * a webhook reports. Without it the AI would answer over the owner. Only looks while a lead wrote recently.
 */
export async function pollOwnMessages(db: Db, api: SendwiaApi, now: Date = new Date()): Promise<number> {
  const oldest = db
    .select({ at: min(conversations.lastInboundAt) })
    .from(conversations)
    .where(gte(conversations.lastInboundAt, new Date(now.getTime() - DAY_MS)))
    .get()?.at
  if (!oldest) return 0
  const accounts = accountLookup(db)
  const events: WaEvent[] = []
  let cursor: string | undefined
  for (let i = 0; i < MAX_STATUS_PAGES; i++) {
    const page = await api.ownMessages(new Date(oldest.getTime() - CLOCK_MARGIN_MS), cursor)
    events.push(...page.items.map((m) => ownMessageEvent(m, accounts, now)).filter((e): e is WaEvent => e !== null))
    if (!page.nextCursor || page.items.length === 0) break
    cursor = page.nextCursor
  }
  return (await handleWaEvents(db, events.sort((a, b) => timeOf(a) - timeOf(b)), now)).processed
}

const timeOf = (e: WaEvent) => ('timestamp' in e ? e.timestamp : 0)

/** Looks up delivery results of recent messages that were only accepted so far (a refusal by Meta comes later). */
export async function pollStatuses(db: Db, api: SendwiaApi, now: Date = new Date()): Promise<number> {
  const oldest = db
    .select({ at: min(messages.createdAt) })
    .from(messages)
    .where(and(eq(messages.direction, 'out'), eq(messages.status, 'sent'), isNotNull(messages.waMessageId), notLike(messages.waMessageId, `${LINKED_ID_PREFIX}%`), gte(messages.createdAt, new Date(now.getTime() - DAY_MS))))
    .get()?.at
  if (!oldest) return 0
  // Sends answered without a WhatsApp id were stored under SendWia's own; statuses use WhatsApp's.
  const unnamed = new Set(
    db.select({ id: messages.waMessageId }).from(messages).where(like(messages.waMessageId, 'msg_%')).all().map((m) => m.id),
  )
  const from = api.serverTime(oldest) - CLOCK_MARGIN_MS
  const events: WaEvent[] = []
  let cursor: string | undefined
  for (let i = 0; i < MAX_STATUS_PAGES; i++) {
    const page = await api.sentMessages(new Date(from), cursor)
    for (const m of page.items) {
      if (!m.id || !m.message_id || !unnamed.has(m.id)) continue
      db.update(messages).set({ waMessageId: m.message_id }).where(eq(messages.waMessageId, m.id)).run()
      db.update(outbox).set({ waMessageId: m.message_id }).where(eq(outbox.waMessageId, m.id)).run()
    }
    events.push(...page.items.map(statusEvent).filter((e): e is WaEvent => e !== null))
    if (!page.nextCursor || page.items.length === 0) break
    cursor = page.nextCursor
  }
  return (await handleWaEvents(db, events, now)).processed
}
