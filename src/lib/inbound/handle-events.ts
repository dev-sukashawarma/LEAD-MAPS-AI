import { and, asc, eq, gte, inArray, isNull, like, lte, or } from 'drizzle-orm'
import { isOptOut } from '@/lib/ai/optout'
import type { Db } from '@/lib/db/client'
import {
  conversations,
  jobs,
  leads,
  messages,
  outbox,
  type Conversation,
  type Lead,
} from '@/lib/db/schema'
import { ALERT_TITLE } from '@/lib/alerts/title'
import { getWaAccount } from '@/lib/wa-accounts/repo'
import { markOptedOut } from '@/lib/leads/opt-out'
import { updateSettings } from '@/lib/settings/repo'
import { isEchoOf, LINKED_ID_PREFIX } from '@/lib/whatsapp/echo'
import { classifyMetaCode } from '@/lib/whatsapp/errors'
import type { WaEvent } from '@/lib/whatsapp/events'

const digits = (phone: string | null | undefined) => (phone ?? '').replace(/\D/g, '')

/**
 * The AI chat a WhatsApp message belongs to: only leads this app has already written to, and
 * only on the number of ours that opened that chat. Anything else (the owner's personal chats,
 * a lead never contacted, a lead writing to another of our numbers) is not the AI's business.
 */
function openedChat(db: Db, leadId: number, accountId: number | undefined): Conversation | null {
  const conv = db.select().from(conversations).where(eq(conversations.leadId, leadId)).get()
  if (!conv) return null
  // The app spoke first: the chat's first message is ours (an opener), not the contact's.
  const first = db
    .select({ direction: messages.direction, author: messages.author })
    .from(messages)
    .where(eq(messages.conversationId, conv.id))
    .orderBy(asc(messages.id))
    .get()
  if (first?.direction !== 'out' || !['ai', 'template', 'human'].includes(first.author)) return null
  if (accountId === undefined) return conv
  const phone = getWaAccount(db, accountId)?.phone ?? null
  if (conv.waFromPhone) {
    if (digits(conv.waFromPhone) !== digits(phone)) return null
    if (conv.waAccountId === accountId) return conv
    // The number was removed and came back: replies must leave from it again.
    db.update(conversations).set({ waAccountId: accountId }).where(eq(conversations.id, conv.id)).run()
    return { ...conv, waAccountId: accountId }
  }
  // Chats from before the number was remembered: the number on the chat, else the first one to answer.
  if (conv.waAccountId !== null && conv.waAccountId !== accountId) return null
  db.update(conversations).set({ waAccountId: accountId, waFromPhone: phone }).where(eq(conversations.id, conv.id)).run()
  return { ...conv, waAccountId: accountId, waFromPhone: phone }
}

/** Every lead with this number: two Google Maps listings can share a phone. */
function leadsWithPhone(db: Db, phone: string): Lead[] {
  const raw = digits(phone)
  if (!raw) return []
  return db.select().from(leads).where(or(eq(leads.phoneE164, `+${raw}`), eq(leads.phoneE164, raw))).all()
}

/** The AI chat with this number, on the number of ours that opened it. */
function chatWith(db: Db, phone: string, accountId: number | undefined): Conversation | null {
  for (const lead of leadsWithPhone(db, phone)) {
    const conv = openedChat(db, lead.id, accountId)
    if (conv) return conv
  }
  return null
}

const STATUS_ORDER = ['pending', 'sent', 'delivered', 'read']

/**
 * Records how a message of ours fared. Updates can arrive twice or out of order, so a status never
 * goes back; a failure is acted on once. Meta accepts a message first and may refuse it seconds later.
 */
function applyStatus(db: Db, ev: Extract<WaEvent, { kind: 'status' }>): boolean {
  const msg = db.select().from(messages).where(eq(messages.waMessageId, ev.waMessageId)).get()
  const item = db.select().from(outbox).where(eq(outbox.waMessageId, ev.waMessageId)).get()
  if (!msg && !item) return false
  const current = msg?.status ?? item!.status
  if (current === 'failed') return false

  if (ev.status !== 'failed') {
    if (STATUS_ORDER.indexOf(ev.status) <= STATUS_ORDER.indexOf(current)) return false
    if (msg) db.update(messages).set({ status: ev.status }).where(eq(messages.id, msg.id)).run()
    if (item) db.update(outbox).set({ status: 'sent' }).where(eq(outbox.id, item.id)).run()
    return true
  }

  if (current === 'delivered' || current === 'read') return false
  const reason = `${ev.error ?? 'Pesan gagal terkirim'}${ev.errorCode !== undefined ? ` (Meta ${ev.errorCode})` : ''}`
  if (msg) db.update(messages).set({ status: 'failed' }).where(eq(messages.id, msg.id)).run()
  if (item) {
    // ChatGercep still thinks this lead got the opener.
    const known = item.handoffState === 'confirm' || item.handoffState === 'confirmed'
    db.update(outbox)
      .set({ status: 'failed', lastError: reason, ...(known ? { handoffState: 'cancel' as const } : {}) })
      .where(eq(outbox.id, item.id))
      .run()
  }
  const action = classifyMetaCode(ev.errorCode)
  if (action === 'invalid_recipient' && item) db.update(leads).set({ waStatus: 'invalid' }).where(eq(leads.id, item.leadId)).run()
  if (action === 'pause_all') updateSettings(db, { globalPause: true, pauseReason: reason })
  // A reply that was refused after all: the lead still waits, and only a person can tell what to do.
  if (msg && !item) db.update(conversations).set({ needsHuman: true }).where(eq(conversations.id, msg.conversationId)).run()
  return true
}

/** The clock of this computer and SendWia's may differ by hours. */
const ECHO_WINDOW_MS = 12 * 60 * 60_000

/** True when SendWia reports a message this app sent through the linked device; remembers it, so each report counts once. */
function recordEcho(db: Db, conversationId: number, ev: Extract<WaEvent, { kind: 'own_message' }>): boolean {
  if (db.select({ id: messages.id }).from(messages).where(eq(messages.echoId, ev.waMessageId)).get()) return true
  const sent = db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.direction, 'out'),
        isNull(messages.echoId),
        // No id: a manual reply being sent right now, or one whose answer got lost.
        or(like(messages.waMessageId, `${LINKED_ID_PREFIX}%`), and(isNull(messages.waMessageId), inArray(messages.status, ['sending', 'unknown']))),
        gte(messages.createdAt, new Date(ev.timestamp - ECHO_WINDOW_MS)),
        lte(messages.createdAt, new Date(ev.timestamp + ECHO_WINDOW_MS)),
      ),
    )
    .orderBy(asc(messages.id))
    .all()
    .find((m) => isEchoOf(m, ev.body))
  if (!sent) return false
  // The report proves that an uncertain one arrived.
  db.update(messages).set({ echoId: ev.waMessageId, ...(sent.status === 'unknown' ? { status: 'sent' } : {}) }).where(eq(messages.id, sent.id)).run()
  return true
}

export async function handleWaEvents(
  db: Db,
  events: WaEvent[],
  now: Date = new Date(),
): Promise<{ processed: number }> {
  let count = 0

  for (const ev of events) {
    if (ev.kind === 'status') {
      if (applyStatus(db, ev)) count++
    } else if (ev.kind === 'opt_out') {
      const lead = leadsWithPhone(db, ev.phone).find((l) => l.status !== 'opted_out')
      if (!lead?.phoneE164) continue
      markOptedOut(db, { id: lead.id, phoneE164: lead.phoneE164 }, 'sendwia_stop', now)
      count++
    } else if (ev.kind === 'message') {
      const conv = chatWith(db, ev.from, ev.accountId)
      if (!conv) continue

      const msgTime = new Date(ev.timestamp)
      const added = db.transaction((tx) => {
        // The webhook and the poller can report the same message at the same moment.
        const msg = tx
          .insert(messages)
          .values({
            conversationId: conv.id,
            direction: 'in',
            author: 'lead',
            body: ev.body,
            mediaUrl: ev.mediaUrl ?? null,
            waMessageId: ev.waMessageId,
            createdAt: msgTime,
          })
          .onConflictDoNothing()
          .returning()
          .get()
        if (!msg) {
          // A photo is listed before its file is ready; the second report brings the address.
          if (ev.mediaUrl) {
            tx.update(messages).set({ mediaUrl: ev.mediaUrl }).where(and(eq(messages.waMessageId, ev.waMessageId), isNull(messages.mediaUrl))).run()
          }
          return false
        }
        const latest = conv.lastInboundAt && conv.lastInboundAt > msgTime ? conv.lastInboundAt : msgTime
        tx.update(conversations).set({ lastInboundAt: latest, updatedAt: now }).where(eq(conversations.id, conv.id)).run()
        // Where ChatGercep answers, no AI job reads this: the opt-out is recorded here, and ChatGercep says goodbye.
        if (conv.handledBy === 'chatgercep' && isOptOut(ev.body)) {
          const lead = tx.select({ id: leads.id, phoneE164: leads.phoneE164 }).from(leads).where(eq(leads.id, conv.leadId)).get()
          if (lead?.phoneE164) markOptedOut(tx as unknown as Db, { id: lead.id, phoneE164: lead.phoneE164 }, 'keyword', now)
          return true
        }
        tx.insert(jobs)
          .values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id }, status: 'pending', createdAt: now })
          .run()
        return true
      })
      if (added) count++
    } else if (ev.kind === 'own_message') {
      // Our own alert to the owner, whose number may also be a test lead.
      if (ev.body.startsWith(ALERT_TITLE)) continue
      // The owner answered from the phone or the SendWia dashboard: show it in the chat and, if the AI had handed
      // the chat over, the handoff is done, so the AI picks up the lead's next message.
      const conv = chatWith(db, ev.to, ev.accountId)
      if (!conv) continue // only chats the AI is part of, never the owner's other chats
      if (recordEcho(db, conv.id, ev)) continue // our own reply, sent through the linked device
      const byChatgercep = conv.handledBy === 'chatgercep'
      const at = new Date(ev.timestamp)
      const inserted = db
        .insert(messages)
        .values({
          conversationId: conv.id,
          direction: 'out',
          author: byChatgercep ? 'chatgercep' : 'human',
          body: ev.body,
          waMessageId: ev.waMessageId,
          status: 'sent',
          createdAt: at,
        })
        .onConflictDoNothing()
        .run()
      if (inserted.changes === 0) continue // already recorded (sent by this app)
      // An answer that is reported late does not settle what the lead asked after it.
      const settled = !byChatgercep || conv.lastInboundAt === null || at > conv.lastInboundAt
      db.update(conversations).set({ ...(settled ? { needsHuman: false } : {}), updatedAt: now }).where(eq(conversations.id, conv.id)).run()
      count++
    }
  }

  return { processed: count }
}