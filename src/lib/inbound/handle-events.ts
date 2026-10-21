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

      // Update conversation; replies go out from the number the lead wrote to
      db.update(conversations)
        .set({ lastInboundAt: msgTime, updatedAt: now, ...(ev.accountId ? { waAccountId: ev.accountId } : {}) })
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
      const conv = lead ? db.select().from(conversations).where(eq(conversations.leadId, lead.id)).get() : undefined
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