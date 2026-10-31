import { and, asc, eq, gt, lt, sql } from 'drizzle-orm'
import { isOptOut, optOutConfirmation } from '@/lib/ai/optout'
import type { AiResponder } from '@/lib/ai/responder'
import { addMessage, flagNeedsHuman, isWithinReplyWindow, usesLinkedWhatsApp } from '@/lib/conversations/repo'
import type { Db } from '@/lib/db/client'
import {
  conversations,
  jobs,
  leads,
  messages,
  optOuts,
} from '@/lib/db/schema'
import { imagesForLead, instructionsForLead } from '@/lib/outreach/start'
import { getSettings } from '@/lib/settings/repo'
import type { WhatsAppClient } from '@/lib/whatsapp/client'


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
  const { aiAutoReply, aiStopped, aiHandoffOnInterest, maxAiReplies, replyDelaySec } = getSettings(db)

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

      // The opt-out always counts; no confirmation is sent while the AI is stopped.
      if (!aiStopped) {
        try {
          const confirmation = optOutConfirmation(lead.country)
          await wa.sendText(lead.phoneE164, confirmation, conv.waAccountId)
          addMessage(db, {
            conversationId: conv.id,
            direction: 'out',
            author: 'ai',
            body: confirmation,
            status: 'sent',
          }, now)
        } catch (err) {
          // Ignored or logged
        }
      }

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

    // Step 3: Check 24-hour window
    if (!usesLinkedWhatsApp(db) && !isWithinReplyWindow(conv, now)) {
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

      // The lead sees "typing..." while the AI writes, instead of silence.
      await wa.sendTyping?.(lead.phoneE164, conv.waAccountId).catch(() => {})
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
      const sendUnsentPhotos = async () => {
        if (!shouldSendPhotos || !wa.sendImage || !leadPhone) return
        for (const imgUrl of unsentImages) {
          try {
            await new Promise((r) => setTimeout(r, 1500))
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
        db.insert(optOuts)
          .values({ phoneE164: lead.phoneE164, reason: 'ai_detected', createdAt: now })
          .onConflictDoNothing()
          .run()

        db.update(leads)
          .set({ status: 'opted_out', intent: 'opt_out' })
          .where(eq(leads.id, lead.id))
          .run()

        // The AI writes the goodbye in the lead's own language; fall back to a fixed one.
        const confirmation = decision.reply.trim() || optOutConfirmation(lead.country)
        await wa.sendText(lead.phoneE164, confirmation, conv.waAccountId)
        addMessage(db, {
          conversationId: conv.id,
          direction: 'out',
          author: 'ai',
          body: confirmation,
          status: 'sent',
        }, now)
      } else if (decision.intent === 'auto_reply') {
        // An automated away notice or closed message: stay quiet and wait for the person.
      } else if (decision.intent === 'needs_human') {
        // Send the holding reply ("saya cek dulu ke tim ya") so the lead is not left hanging.
        if (decision.reply.trim()) {
          const { messageId } = await wa.sendText(lead.phoneE164, decision.reply, conv.waAccountId)
          addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: decision.reply, waMessageId: messageId, status: 'sent' }, now)
        }
        await sendUnsentPhotos()
        flagNeedsHuman(db, conv.id)
        db.update(leads).set({ intent: 'needs_human' }).where(eq(leads.id, lead.id)).run()
      } else if (aiHandoffOnInterest && decision.intent === 'interested') {
        // The lead responded well: send reply and any requested photos, then owner takes over to close.
        if (decision.reply.trim()) {
          const { messageId } = await wa.sendText(lead.phoneE164, decision.reply, conv.waAccountId)
          addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: decision.reply, waMessageId: messageId, status: 'sent' }, now)
        }
        await sendUnsentPhotos()
        db.update(conversations).set({ mode: 'human', needsHuman: true, updatedAt: now }).where(eq(conversations.id, conv.id)).run()
        db.update(leads).set({ intent: 'interested' }).where(eq(leads.id, lead.id)).run()
      } else if (!decision.reply.trim()) {
        // Empty reply: stay quiet.
      } else {
        const { messageId } = await wa.sendText(lead.phoneE164, decision.reply, conv.waAccountId)
        addMessage(db, {
          conversationId: conv.id,
          direction: 'out',
          author: 'ai',
          body: decision.reply,
          waMessageId: messageId,
          status: 'sent',
        }, now)
        await sendUnsentPhotos()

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