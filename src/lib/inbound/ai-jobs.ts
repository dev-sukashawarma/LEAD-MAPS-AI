import { asc, eq } from 'drizzle-orm'
import { isOptOut, OPT_OUT_CONFIRMATION } from '@/lib/ai/optout'
import type { AiResponder } from '@/lib/ai/responder'
import { addMessage, flagNeedsHuman, isWithinReplyWindow } from '@/lib/conversations/repo'
import type { Db } from '@/lib/db/client'
import {
  conversations,
  jobs,
  leads,
  messages,
  optOuts,
} from '@/lib/db/schema'
import { instructionsForLead } from '@/lib/outreach/start'
import { getSettings } from '@/lib/settings/repo'
import type { WhatsAppClient } from '@/lib/whatsapp/client'

const MAX_AI_REPLIES = 10

export async function processAiJobs(
  db: Db,
  wa: WhatsAppClient,
  ai: AiResponder,
  now: Date = new Date(),
): Promise<{ processed: number }> {
  const pending = db
    .select()
    .from(jobs)
    .where(eq(jobs.status, 'pending'))
    .orderBy(asc(jobs.id))
    .all()

  let count = 0

  for (const job of pending) {
    if (job.type !== 'ai_reply') continue
    const { conversationId, messageId } = job.payload

    const conv = db.select().from(conversations).where(eq(conversations.id, conversationId)).get()
    const msg = db.select().from(messages).where(eq(messages.id, messageId)).get()
    if (!conv || !msg) {
      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      continue
    }

    const lead = db.select().from(leads).where(eq(leads.id, conv.leadId)).get()
    if (!lead || !lead.phoneE164) {
      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      continue
    }

    // Step 1: Check keyword opt-out without AI
    if (isOptOut(msg.body)) {
      db.insert(optOuts)
        .values({ phoneE164: lead.phoneE164, reason: 'keyword', createdAt: now })
        .onConflictDoNothing()
        .run()

      db.update(leads)
        .set({ status: 'opted_out', intent: 'opt_out' })
        .where(eq(leads.id, lead.id))
        .run()

      try {
        await wa.sendText(lead.phoneE164, OPT_OUT_CONFIRMATION)
        addMessage(db, {
          conversationId: conv.id,
          direction: 'out',
          author: 'ai',
          body: OPT_OUT_CONFIRMATION,
          status: 'sent',
        }, now)
      } catch (err) {
        // Ignored or logged
      }

      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      count++
      continue
    }

    // Step 2: Check human mode or handoff
    if (conv.mode === 'human' || conv.needsHuman) {
      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      continue
    }

    // Step 3: Check 24-hour window
    if (!isWithinReplyWindow(conv, now)) {
      flagNeedsHuman(db, conv.id)
      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      continue
    }

    // Step 4: Safety limit (max 10 AI replies)
    if (conv.aiReplyCount >= MAX_AI_REPLIES) {
      flagNeedsHuman(db, conv.id)
      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      continue
    }

    // Step 5: Call AI responder
    try {
      const { productInfo, aiInstructions } = getSettings(db)
      const allMsgs = db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, conv.id))
        .orderBy(asc(messages.id))
        .all()

      const history = allMsgs.map((m) => ({
        role: (m.author === 'lead' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: m.body,
      }))

      const decision = await ai.respond({
        leadName: lead.name,
        productInfo,
        instructions: instructionsForLead(db, lead.id, aiInstructions),
        messages: history,
      })

      if (decision.intent === 'opt_out') {
        db.insert(optOuts)
          .values({ phoneE164: lead.phoneE164, reason: 'ai_detected', createdAt: now })
          .onConflictDoNothing()
          .run()

        db.update(leads)
          .set({ status: 'opted_out', intent: 'opt_out' })
          .where(eq(leads.id, lead.id))
          .run()

        await wa.sendText(lead.phoneE164, OPT_OUT_CONFIRMATION)
        addMessage(db, {
          conversationId: conv.id,
          direction: 'out',
          author: 'ai',
          body: OPT_OUT_CONFIRMATION,
          status: 'sent',
        }, now)
      } else if (decision.intent === 'needs_human') {
        flagNeedsHuman(db, conv.id)
        db.update(leads).set({ intent: 'needs_human' }).where(eq(leads.id, lead.id)).run()
      } else {
        const { messageId } = await wa.sendText(lead.phoneE164, decision.reply)
        addMessage(db, {
          conversationId: conv.id,
          direction: 'out',
          author: 'ai',
          body: decision.reply,
          waMessageId: messageId,
          status: 'sent',
        }, now)

        db.update(conversations)
          .set({ aiReplyCount: conv.aiReplyCount + 1 })
          .where(eq(conversations.id, conv.id))
          .run()

        db.update(leads).set({ intent: decision.intent }).where(eq(leads.id, lead.id)).run()
      }
    } catch (err) {
      flagNeedsHuman(db, conv.id)
    }

    db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
    count++
  }

  return { processed: count }
}