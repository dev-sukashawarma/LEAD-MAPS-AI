import { and, asc, eq, gt, gte, isNull, lt, sql } from 'drizzle-orm'
import { isOptOut, optOutConfirmation } from '@/lib/ai/optout'
import type { AiResponder } from '@/lib/ai/responder'
import { addMessage, canReplyNow, flagNeedsHuman } from '@/lib/conversations/repo'
import type { Db } from '@/lib/db/client'
import {
  conversations,
  jobs,
  leads,
  messages,
} from '@/lib/db/schema'
import { markOptedOut } from '@/lib/leads/opt-out'
import { imagesForLead, instructionsForLead } from '@/lib/outreach/start'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import type { WhatsAppClient } from '@/lib/whatsapp/client'
import { classifyWaError } from '@/lib/whatsapp/errors'
import { splitIntoBubbles, typingDelayMs } from '@/lib/ai/bubbles'

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Confirms an opt-out. Best effort: SendWia may already refuse messages to someone who wrote STOP. */
async function sendGoodbye(
  db: Db,
  wa: WhatsAppClient,
  chat: { id: number; waAccountId: number | null; phone: string },
  text: string,
  now: Date,
): Promise<void> {
  try {
    const { messageId } = await wa.sendText(chat.phone, text, chat.waAccountId)
    addMessage(db, { conversationId: chat.id, direction: 'out', author: 'ai', body: text, waMessageId: messageId, status: 'sent' }, now)
  } catch (err) {
    console.error(`Opt-out confirmation in chat ${chat.id} failed:`, err)
  }
}

export async function processAiJobs(
  db: Db,
  wa: WhatsAppClient,
  ai: AiResponder,
  now: Date = new Date(),
  { sleep = realSleep }: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<{ processed: number }> {
  const pending = db
    .select()
    .from(jobs)
    .where(eq(jobs.status, 'pending'))
    .orderBy(asc(jobs.id))
    .all()

  let count = 0
  const { aiAutoReply, aiStopped, aiHandoffOnInterest, maxAiReplies, replyDelaySec, splitReplies } = getSettings(db)

  for (const job of pending) {
    if (job.type !== 'ai_reply') continue
    const { conversationId, messageId } = job.payload

    const conv = db.select().from(conversations).where(eq(conversations.id, conversationId)).get()
    const msg = db.select().from(messages).where(eq(messages.id, messageId)).get()
    if (!conv || !msg) {
      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      continue
    }
    // ChatGercep answers here; watchHandedChats() deals with this job.
    if (conv.handledBy === 'chatgercep') continue

    const lead = db.select().from(leads).where(eq(leads.id, conv.leadId)).get()
    if (!lead || !lead.phoneE164) {
      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      continue
    }

    // They asked to stop earlier: no reply reaches them any more, whatever they write now.
    if (lead.status === 'opted_out') {
      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      continue
    }

    // Step 1: Check keyword opt-out without AI
    if (isOptOut(msg.body)) {
      markOptedOut(db, { id: lead.id, phoneE164: lead.phoneE164 }, 'keyword', now)
      // The opt-out always counts; no confirmation is sent while the AI is stopped.
      if (!aiStopped) await sendGoodbye(db, wa, { ...conv, phone: lead.phoneE164 }, optOutConfirmation(lead.country), now)

      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      count++
      continue
    }

    // One reply per incoming chat: a burst of messages gets a single answer, sent once
    // the lead has gone quiet, and nothing is answered twice.
    const isForced = Boolean((job.payload as { forceReply?: boolean })?.forceReply)
    if (!isForced) {
      const later = db
        .select({ id: messages.id, direction: messages.direction })
        .from(messages)
        .where(and(eq(messages.conversationId, conv.id), gt(messages.id, msg.id)))
        .all()
      if (later.length > 0) {
        // A newer lead message has its own job, or the chat was already answered.
        db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
        continue
      }
      if (now.getTime() - msg.createdAt.getTime() < replyDelaySec * 1000) continue
    } else {
      // A restart in the middle of this answer: part of it was sent already, so do not start over.
      const started = db
        .select({ id: messages.id })
        .from(messages)
        .where(and(eq(messages.conversationId, conv.id), eq(messages.author, 'ai'), gte(messages.createdAt, job.createdAt)))
        .get()
      if (started) {
        db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
        continue
      }
    }

    // No loops with auto-replies: a message the lead already sent before is not answered again.
    const repeated = db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conv.id),
          eq(messages.direction, 'in'),
          lt(messages.id, msg.id),
          sql`lower(trim(${messages.body})) = ${msg.body.trim().toLowerCase()}`,
        ),
      )
      .get()
    if (repeated) {
      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      continue
    }

    // Step 2: Check human mode, handoff, or AI replies switched off in Settings
    if (conv.mode === 'human' || conv.needsHuman || !aiAutoReply || aiStopped) {
      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      continue
    }

    // Step 3: too late for a free reply (Meta's 24 hours, unless the linked device can answer)
    if (!canReplyNow(db, conv, now)) {
      flagNeedsHuman(db, conv.id)
      db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
      continue
    }

    // Step 4: Safety limit on AI replies per chat
    if (conv.aiReplyCount >= maxAiReplies) {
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

      const campaignImages = imagesForLead(db, lead.id)
      const alreadySentImages = new Set(
        allMsgs.filter((m) => m.direction === 'out' && m.mediaUrl).map((m) => m.mediaUrl),
      )
      const unsentImages = campaignImages.filter((img) => Boolean(img) && !alreadySentImages.has(img))

      const decision = await ai.respond({
        leadName: lead.name,
        lead: { kind: lead.kind, category: lead.category, city: lead.city, rating: lead.rating, ratingCount: lead.ratingCount, about: lead.about },
        productInfo,
        instructions: instructionsForLead(db, lead.id, aiInstructions),
        messages: history,
        handoffOnInterest: aiHandoffOnInterest,
        hasPhotos: unsentImages.length > 0,
      })

      const leadAskedPhotos =
        /\b(foto|gambar|menu|pricelist|paket|katalog|brosur|daftar harga)\b/i.test(msg.body) ||
        (/\b(boleh|mau|kirim|silakan|siap|oke|ok|ya)\b/i.test(msg.body) &&
          history.some((h) => h.role === 'assistant' && /\b(foto|gambar|menu|pricelist|paket|katalog|brosur|daftar harga|promo)\b/i.test(h.content)))

      const shouldSendPhotos = Boolean(decision.sendPhotos || leadAskedPhotos) && unsentImages.length > 0

      const leadPhone = lead.phoneE164
      /** Sends the reply as one message, or as a few short ones with a human pause in between (each is charged). */
      const sendReply = async (text: string) => {
        const bubbles = splitReplies ? splitIntoBubbles(text) : [text.trim()]
        for (const [i, bubble] of bubbles.entries()) {
          if (i > 0) await sleep(typingDelayMs(bubble))
          // Tied to the job: when a restart repeats it, SendWia refuses a second answer instead of delivering it.
          const idempotencyKey = `reply-${job.id}-${job.createdAt.getTime()}-${i}`
          const { messageId } = await wa.sendText(leadPhone, bubble, conv.waAccountId, { idempotencyKey })
          addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: bubble, waMessageId: messageId, status: 'sent' }, new Date(now.getTime() + i))
        }
      }
      const sendUnsentPhotos = async () => {
        if (!shouldSendPhotos) return
        for (const imgUrl of unsentImages) {
          try {
            await sleep(1500)
            const imgRes = await wa.sendImage(leadPhone, imgUrl, undefined, conv.waAccountId)
            addMessage(
              db,
              {
                conversationId: conv.id,
                direction: 'out',
                author: 'ai',
                body: '[Foto]',
                mediaUrl: imgUrl,
                waMessageId: imgRes.messageId,
                status: 'sent',
              },
              new Date(),
            )
          } catch (imgErr) {
            console.error(`Gagal mengirim foto promo ${imgUrl} ke ${lead.phoneE164}:`, imgErr)
          }
        }
      }

      if (decision.intent === 'opt_out') {
        markOptedOut(db, { id: lead.id, phoneE164: leadPhone }, 'ai_detected', now)
        // The AI writes the goodbye in the lead's own language; fall back to a fixed one.
        await sendGoodbye(db, wa, { ...conv, phone: leadPhone }, decision.reply.trim() || optOutConfirmation(lead.country), now)
      } else if (decision.intent === 'auto_reply') {
        // An automated away notice or closed message: stay quiet and wait for the person.
      } else if (decision.intent === 'needs_human') {
        // Send the holding reply ("saya cek dulu ke tim ya") so the lead is not left hanging.
        if (decision.reply.trim()) await sendReply(decision.reply)
        await sendUnsentPhotos()
        flagNeedsHuman(db, conv.id)
        db.update(leads).set({ intent: 'needs_human' }).where(eq(leads.id, lead.id)).run()
      } else if (aiHandoffOnInterest && decision.intent === 'interested') {
        // The lead responded well: send reply and any requested photos, then owner takes over to close.
        if (decision.reply.trim()) await sendReply(decision.reply)
        await sendUnsentPhotos()
        db.update(conversations).set({ mode: 'human', needsHuman: true, updatedAt: now }).where(eq(conversations.id, conv.id)).run()
        db.update(leads).set({ intent: 'interested' }).where(eq(leads.id, lead.id)).run()
      } else if (!decision.reply.trim()) {
        // Empty reply: stay quiet.
      } else {
        await sendReply(decision.reply)
        await sendUnsentPhotos()

        db.update(conversations)
          .set({ aiReplyCount: conv.aiReplyCount + 1 })
          .where(eq(conversations.id, conv.id))
          .run()

        db.update(leads).set({ intent: decision.intent }).where(eq(leads.id, lead.id)).run()
      }
    } catch (err) {
      console.error(`AI reply in chat ${conv.id} failed:`, err)
      flagNeedsHuman(db, conv.id)
      // Out of balance, a refused key and the like stop every message: say so in the banner.
      if (classifyWaError(err) === 'pause_all') {
        updateSettings(db, { globalPause: true, pauseReason: err instanceof Error ? err.message : String(err) })
      }
    }

    db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
    count++
  }

  return { processed: count }
}

/** Only lead messages this recent are followed up: after 24 hours WhatsApp no longer allows a free reply. */
export const RECOVERY_MAX_AGE_MS = 24 * 60 * 60 * 1000
/** Finished jobs are kept this long (longer than RECOVERY_MAX_AGE_MS, so a retry is never repeated). */
export const DONE_JOB_TTL_MS = 3 * 24 * 60 * 60 * 1000

/** Deletes finished jobs older than DONE_JOB_TTL_MS so the table stays small. */
export function pruneDoneJobs(db: Db, now: Date = new Date()): number {
  return db
    .delete(jobs)
    .where(and(eq(jobs.status, 'done'), lt(jobs.createdAt, new Date(now.getTime() - DONE_JOB_TTL_MS))))
    .run().changes
}

/**
 * Automatically recovers conversations where the lead sent a message that wasn't answered
 * (e.g. greeting bots, leads asking questions, or chats that got stuck in needsHuman),
 * or where the lead agreed to receive photos/promo but only got a holding line.
 * Automatically queues them for AI response so no manual button-clicking is needed.
 *
 * Each lead message gets at most one forced retry: when the AI still chooses not to answer
 * (an away notice, an empty reply), the chat is not queued again until the lead writes anew.
 * Chats the owner took over (mode "human") and chats ChatGercep answers are left alone.
 */
export function recoverUnansweredChats(db: Db, now: Date = new Date(), maxBatch = 5): number {
  const { aiAutoReply, aiStopped, maxAiReplies } = getSettings(db)
  if (!aiAutoReply || aiStopped) return 0

  // Read the jobs once (instead of once per chat): chats with a pending job, and messages already retried.
  const pendingConvs = new Set<number>()
  const retriedMsgs = new Set<number>()
  for (const job of db.select({ payload: jobs.payload, status: jobs.status }).from(jobs).where(eq(jobs.type, 'ai_reply')).all()) {
    if (job.status === 'pending') pendingConvs.add(job.payload.conversationId)
    if (job.payload.forceReply) retriedMsgs.add(job.payload.messageId)
  }
  const oldest = new Date(now.getTime() - RECOVERY_MAX_AGE_MS)

  const activeConvs = db
    .select({
      conversation: conversations,
      lead: leads,
    })
    .from(conversations)
    .innerJoin(leads, eq(conversations.leadId, leads.id))
    .where(and(eq(leads.status, 'active'), isNull(conversations.handledBy)))
    .all()

  let queued = 0
  for (const { conversation: conv, lead } of activeConvs) {
    if (queued >= maxBatch) break

    // Skip opted out or clearly uninterested leads
    if (lead.intent === 'opt_out' || lead.intent === 'not_interested') continue
    if (conv.aiReplyCount >= maxAiReplies) continue
    // The owner took this chat over (by hand, or after an interested lead was handed off).
    if (conv.mode === 'human') continue
    // Already queued, or nothing new from the lead since the last message.
    if (pendingConvs.has(conv.id)) continue
    if (conv.lastInboundAt && conv.lastInboundAt < oldest) continue

    // Get the messages of this conversation
    const msgs = db
      .select({ id: messages.id, direction: messages.direction, author: messages.author, body: messages.body, createdAt: messages.createdAt })
      .from(messages)
      .where(eq(messages.conversationId, conv.id))
      .orderBy(asc(messages.id))
      .all()

    if (msgs.length === 0) continue

    const lastMsg = msgs[msgs.length - 1]
    const lastInbound = msgs.filter((m) => m.direction === 'in').at(-1)
    if (!lastInbound) continue
    // One forced retry per lead message, and only for recent ones.
    if (retriedMsgs.has(lastInbound.id) || lastInbound.createdAt < oldest) continue

    // Scenario A: The last message in the chat is from the lead
    const isWaitingForAnswer = lastMsg.direction === 'in'

    // Scenario B: The last message was an AI holding message ("sebentar ya..."), and lead asked/agreed for info/photos
    const isHoldingLine =
      lastMsg.direction === 'out' &&
      lastMsg.author === 'ai' &&
      /sebentar ya|siapkan|siapin/i.test(lastMsg.body)

    if (isWaitingForAnswer || isHoldingLine) {
      db.insert(jobs)
        .values({
          type: 'ai_reply',
          payload: { conversationId: conv.id, messageId: lastInbound.id, forceReply: true },
          status: 'pending',
          createdAt: now,
        })
        .run()

      db.update(conversations)
        .set({ mode: 'ai', needsHuman: false, updatedAt: now })
        .where(eq(conversations.id, conv.id))
        .run()

      queued++
    }
  }

  return queued
}
