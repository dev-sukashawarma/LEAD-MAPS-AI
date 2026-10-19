import { eq, or } from 'drizzle-orm'
import { getOrCreateConversation } from '@/lib/conversations/repo'
import type { Db } from '@/lib/db/client'
import {
  conversations,
  jobs,
  leads,
  messages,
  outbox,
} from '@/lib/db/schema'
import type { WaEvent } from '@/lib/whatsapp/webhook'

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

      const msgTime = new Date(ev.timestamp)
      const conv = getOrCreateConversation(db, lead.id, now)

      // Update conversation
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
    }
  }

  return { processed: count }
}