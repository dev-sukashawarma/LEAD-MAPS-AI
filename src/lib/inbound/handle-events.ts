import { asc, eq, or } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  conversations,
  jobs,
  leads,
  messages,
  outbox,
  type Conversation,
} from '@/lib/db/schema'
import { getWaAccount } from '@/lib/wa-accounts/repo'
import type { WaEvent } from '@/lib/whatsapp/webhook'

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
  if (accountId === undefined) return conv // Cloud API: a single number
  const phone = getWaAccount(db, accountId)?.phone ?? null
  if (conv.waFromPhone) return digits(conv.waFromPhone) === digits(phone) ? conv : null
  // Chats from before the number was remembered: the number on the chat, else the first one to answer.
  if (conv.waAccountId !== null && conv.waAccountId !== accountId) return null
  db.update(conversations).set({ waAccountId: accountId, waFromPhone: phone }).where(eq(conversations.id, conv.id)).run()
  return { ...conv, waAccountId: accountId, waFromPhone: phone }
}

export async function handleWaEvents(
  db: Db,
  events: WaEvent[],
  now: Date = new Date(),
): Promise<{ processed: number }> {
  let count = 0

  for (const ev of events) {
    if (ev.kind === 'status') {
      const outboxStatus = ev.status === 'failed' ? 'failed' : 'sent'
      db.update(outbox)
        .set({
          status: outboxStatus,
          ...(ev.errorCode !== undefined ? { lastError: `Error ${ev.errorCode}` } : {}),
        })
        .where(eq(outbox.waMessageId, ev.waMessageId))
        .run()

      db.update(messages)
        .set({ status: ev.status })
        .where(eq(messages.waMessageId, ev.waMessageId))
        .run()

      count++
    } else if (ev.kind === 'message') {
      // Idempotency: check waMessageId
      const existing = db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.waMessageId, ev.waMessageId))
        .get()
      if (existing) continue

      // Find lead by matching phone
      const rawPhone = ev.from.replace(/\D/g, '')
      const lead = db
        .select()
        .from(leads)
        .where(
          or(
            eq(leads.phoneE164, `+${rawPhone}`),
            eq(leads.phoneE164, rawPhone),
          ),
        )
        .get()

      if (!lead) continue
      const conv = openedChat(db, lead.id, ev.accountId)
      if (!conv) continue

      const msgTime = new Date(ev.timestamp)
      db.update(conversations)
        .set({ lastInboundAt: msgTime, updatedAt: now })
        .where(eq(conversations.id, conv.id))
        .run()

      // Add message
      const msg = db
        .insert(messages)
        .values({
          conversationId: conv.id,
          direction: 'in',
          author: 'lead',
          body: ev.body,
          waMessageId: ev.waMessageId,
          createdAt: msgTime,
        })
        .returning()
        .get()

      // Queue AI reply job
      db.insert(jobs)
        .values({
          type: 'ai_reply',
          payload: { conversationId: conv.id, messageId: msg.id },
          status: 'pending',
          createdAt: now,
        })
        .run()

      count++
    } else if (ev.kind === 'own_message') {
      // The owner answered from the phone: show it in the chat and, if the AI had handed
      // the chat over, the handoff is done, so the AI picks up the lead's next message.
      const rawPhone = ev.to.replace(/\D/g, '')
      const lead = db
        .select({ id: leads.id })
        .from(leads)
        .where(or(eq(leads.phoneE164, `+${rawPhone}`), eq(leads.phoneE164, rawPhone)))
        .get()
      const conv = lead ? openedChat(db, lead.id, ev.accountId) : null
      if (!conv) continue // only chats the AI is part of, never the owner's other chats
      const inserted = db
        .insert(messages)
        .values({
          conversationId: conv.id,
          direction: 'out',
          author: 'human',
          body: ev.body,
          waMessageId: ev.waMessageId,
          status: 'sent',
          createdAt: new Date(ev.timestamp),
        })
        .onConflictDoNothing()
        .run()
      if (inserted.changes === 0) continue // already recorded (sent by this app)
      db.update(conversations).set({ needsHuman: false, updatedAt: now }).where(eq(conversations.id, conv.id)).run()
      count++
    }
  }

  return { processed: count }
}