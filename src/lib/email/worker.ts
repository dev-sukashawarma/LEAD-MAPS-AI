import { and, asc, count, desc, eq, gte, inArray, lte } from 'drizzle-orm'
import { isOptOut } from '@/lib/ai/optout'
import type { AiResponder } from '@/lib/ai/responder'
import type { Db } from '@/lib/db/client'
import { emailMessages, emailOutbox, emailThreads, leads } from '@/lib/db/schema'
import { isWithinWorkingHours, nextWorkingStart, pickDelayMs } from '@/lib/queue/schedule'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import type { EmailInbox } from './inbox'
import { parseIncoming, type IncomingEmail } from './parse'
import { addEmailMessage, emailInstructions, flagEmailNeedsHuman, leadByEmail, sendInThread } from './repo'
import type { EmailSender } from './sender'

const DAY_MS = 24 * 60 * 60_000
const MAX_SEND_ATTEMPTS = 3
const RETRY_BACKOFF_MS = [5 * 60_000, 30 * 60_000]

const EMAIL_OPT_OUT_CONFIRMATION = {
  id: 'Baik, kami tidak akan mengirim email lagi ke alamat ini. Mohon maaf atas gangguannya.',
  en: 'Understood, we will not email this address again. Sorry for the interruption.',
}

/** Sends at most one AI-written first email per call, within the daily cap, delay and hours. */
export async function processEmailOutbox(db: Db, sender: EmailSender, ai: AiResponder, now: Date = new Date()): Promise<boolean> {
  const s = getSettings(db)
  if (s.emailPaused || s.aiStopped) return false
  if (s.emailNextAllowedAt !== null && now.getTime() < s.emailNextAllowedAt) return false
  const sentLast24h =
    db
      .select({ n: count() })
      .from(emailOutbox)
      .where(and(eq(emailOutbox.status, 'sent'), gte(emailOutbox.sentAt, new Date(now.getTime() - DAY_MS))))
      .get()?.n ?? 0
  if (sentLast24h >= s.emailDailyCap) return false

  const queue = db
    .select({ item: emailOutbox, lead: leads })
    .from(emailOutbox)
    .innerJoin(leads, eq(emailOutbox.leadId, leads.id))
    .where(and(eq(emailOutbox.status, 'pending'), lte(emailOutbox.sendAfter, now)))
    .orderBy(asc(emailOutbox.id))
    .all()

  for (const { item, lead } of queue) {
    if (!lead.email || lead.status !== 'active') {
      db.update(emailOutbox).set({ status: 'failed', lastError: 'Lead tanpa email atau minta berhenti' }).where(eq(emailOutbox.id, item.id)).run()
      continue
    }
    if (!isWithinWorkingHours(now, lead.timezone, s)) {
      if (lead.timezone) {
        db.update(emailOutbox).set({ sendAfter: nextWorkingStart(now, lead.timezone, s) }).where(eq(emailOutbox.id, item.id)).run()
      }
      continue
    }
    if (!ai.writeEmailOpener) throw new Error('AI belum bisa menulis email')

    const attempts = item.attempts + 1
    db.update(emailOutbox).set({ status: 'sending', attempts }).where(eq(emailOutbox.id, item.id)).run()
    try {
      const instructions = item.instructions?.trim() ? item.instructions : s.aiInstructions
      const { subject, body } = await ai.writeEmailOpener({
        leadName: lead.name,
        category: lead.category,
        city: lead.city,
        country: lead.country,
        kind: lead.kind,
        instructions,
      })
      const { messageId } = await sender.send({ to: lead.email, subject, text: body })

      db.update(emailOutbox).set({ status: 'sent', sentAt: now }).where(eq(emailOutbox.id, item.id)).run()
      db.update(leads).set({ emailStatus: 'contacted' }).where(eq(leads.id, lead.id)).run()
      const thread = db
        .insert(emailThreads)
        .values({ leadId: lead.id, subject, instructions: item.instructions, updatedAt: now })
        .onConflictDoUpdate({ target: emailThreads.leadId, set: { subject, instructions: item.instructions, updatedAt: now } })
        .returning()
        .get()
      addEmailMessage(db, { threadId: thread.id, direction: 'out', author: 'ai', subject, body, messageId, status: 'sent' }, now)
      updateSettings(db, {
        emailNextAllowedAt: now.getTime() + pickDelayMs({ ...s, minDelaySec: s.emailMinDelaySec, maxDelaySec: s.emailMaxDelaySec }),
      })
      return true
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (attempts >= MAX_SEND_ATTEMPTS) {
        db.update(emailOutbox).set({ status: 'failed', lastError: message }).where(eq(emailOutbox.id, item.id)).run()
      } else {
        const sendAfter = new Date(now.getTime() + (RETRY_BACKOFF_MS[attempts - 1] ?? 30 * 60_000))
        db.update(emailOutbox).set({ status: 'pending', sendAfter, lastError: message }).where(eq(emailOutbox.id, item.id)).run()
      }
      return false
    }
  }
  return false
}

/**
 * Files incoming mail under the lead it came from: replies to our emails (matched by
 * In-Reply-To, else by sender address) become thread messages; bounces mark the lead.
 * Mail from unknown senders is ignored, so the mailbox's other mail never reaches the AI.
 */
export function storeIncomingEmails(db: Db, emails: IncomingEmail[], now: Date = new Date()): number {
  let stored = 0
  for (const email of emails) {
    if (email.bounce) {
      for (const address of email.bouncedRecipients) {
        const lead = leadByEmail(db, address)
        if (lead && lead.emailStatus !== 'new') db.update(leads).set({ emailStatus: 'bounced' }).where(eq(leads.id, lead.id)).run()
      }
      continue
    }
    if (email.messageId && db.select({ id: emailMessages.id }).from(emailMessages).where(eq(emailMessages.messageId, email.messageId)).get()) {
      continue
    }

    const parentIds = [email.inReplyTo, ...email.references].filter((id): id is string => Boolean(id))
    const parent = parentIds.length
      ? db.select({ threadId: emailMessages.threadId }).from(emailMessages).where(inArray(emailMessages.messageId, parentIds)).get()
      : undefined
    let threadId = parent?.threadId
    if (!threadId && email.from) {
      const lead = leadByEmail(db, email.from)
      threadId = lead ? db.select({ id: emailThreads.id }).from(emailThreads).where(eq(emailThreads.leadId, lead.id)).get()?.id : undefined
    }
    if (!threadId) continue

    addEmailMessage(
      db,
      {
        threadId,
        direction: 'in',
        author: 'lead',
        subject: email.subject,
        body: email.text || '(email tanpa teks)',
        messageId: email.messageId,
        // Autoresponder mail is filed but never answered; an unsubscribe request is still acted on.
        status: email.autoReply && !isOptOut(email.subject) ? 'handled' : null,
        autoReply: email.autoReply,
      },
      now,
    )
    stored++
  }
  return stored
}

/** Reads new mail over IMAP and files replies; remembers where it stopped and any error. */
export async function pollEmailInbox(db: Db, inbox: EmailInbox, now: Date = new Date()): Promise<number> {
  const s = getSettings(db)
  try {
    const { position, raws } = await inbox.fetchNew({ uid: s.emailImapUid, uidValidity: s.emailImapUidValidity })
    const emails: IncomingEmail[] = []
    for (const raw of raws) {
      try {
        emails.push(await parseIncoming(raw))
      } catch (err) {
        console.error('Unreadable email skipped:', err)
      }
    }
    const stored = storeIncomingEmails(db, emails, now)
    updateSettings(db, {
      emailImapUid: position.uid,
      emailImapUidValidity: position.uidValidity,
      emailLastCheckAt: now.getTime(),
      emailLastError: null,
    })
    return stored
  } catch (err) {
    updateSettings(db, { emailLastCheckAt: now.getTime(), emailLastError: err instanceof Error ? err.message : String(err) })
    throw err
  }
}

/** Answers the latest unanswered lead email in each thread, like the WhatsApp AI does for chats. */
export async function processEmailReplies(db: Db, sender: EmailSender, ai: AiResponder, now: Date = new Date()): Promise<number> {
  const s = getSettings(db)
  const threads = db
    .select({ thread: emailThreads, lead: leads })
    .from(emailThreads)
    .innerJoin(leads, eq(emailThreads.leadId, leads.id))
    .all()
  let answered = 0

  for (const { thread, lead } of threads) {
    const last = db.select().from(emailMessages).where(eq(emailMessages.threadId, thread.id)).orderBy(desc(emailMessages.id)).get()
    if (!last || last.direction !== 'in' || last.status !== null) continue
    if (now.getTime() - last.createdAt.getTime() < s.replyDelaySec * 1000) continue
    const markHandled = () => db.update(emailMessages).set({ status: 'handled' }).where(eq(emailMessages.id, last.id)).run()

    if (!lead.email || lead.status !== 'active') {
      markHandled()
      continue
    }
    // Gmail's "Unsubscribe" link (List-Unsubscribe) sends a mail with that subject: stop quietly.
    if (isOptOut(last.subject ?? '')) {
      db.update(leads).set({ status: 'opted_out', intent: 'opt_out' }).where(eq(leads.id, lead.id)).run()
      markHandled()
      continue
    }
    if (isOptOut(last.body)) {
      db.update(leads).set({ status: 'opted_out', intent: 'opt_out' }).where(eq(leads.id, lead.id)).run()
      markHandled()
      if (s.aiStopped) continue // the opt-out counts, but nothing is sent while the AI is stopped
      const goodbye = lead.country === 'ID' ? EMAIL_OPT_OUT_CONFIRMATION.id : EMAIL_OPT_OUT_CONFIRMATION.en
      await sendInThread(db, sender, thread.id, goodbye, 'ai', now).catch((err) => console.error('Email opt-out reply failed:', err))
      answered++
      continue
    }
    if (thread.mode === 'human' || thread.needsHuman || !s.aiAutoReply || s.aiStopped) {
      markHandled()
      continue
    }
    if (thread.aiReplyCount >= s.maxAiReplies) {
      flagEmailNeedsHuman(db, thread.id)
      markHandled()
      continue
    }

    try {
      const history = db
        .select()
        .from(emailMessages)
        .where(eq(emailMessages.threadId, thread.id))
        .orderBy(asc(emailMessages.id))
        .all()
        .map((m) => ({ role: (m.direction === 'in' ? 'user' : 'assistant') as 'user' | 'assistant', content: m.body }))
      const decision = await ai.respond({
        leadName: lead.name,
        lead: { kind: lead.kind, category: lead.category, city: lead.city, rating: lead.rating, ratingCount: lead.ratingCount, about: lead.about },
        instructions: emailInstructions(thread, s.aiInstructions),
        messages: history,
        channel: 'email',
        handoffOnInterest: s.aiHandoffOnInterest,
      })
      markHandled()

      if (decision.intent === 'opt_out') {
        db.update(leads).set({ status: 'opted_out', intent: 'opt_out' }).where(eq(leads.id, lead.id)).run()
        const goodbye = decision.reply.trim() || (lead.country === 'ID' ? EMAIL_OPT_OUT_CONFIRMATION.id : EMAIL_OPT_OUT_CONFIRMATION.en)
        await sendInThread(db, sender, thread.id, goodbye, 'ai', now)
      } else if (decision.intent === 'auto_reply' || !decision.reply.trim()) {
        // Autoresponder or nothing worth sending: wait for the person.
      } else {
        await sendInThread(db, sender, thread.id, decision.reply, 'ai', now)
        db.update(emailThreads).set({ aiReplyCount: thread.aiReplyCount + 1 }).where(eq(emailThreads.id, thread.id)).run()
        if (decision.intent === 'needs_human') flagEmailNeedsHuman(db, thread.id)
        // Interested lead: the owner takes the thread over to close it.
        if (s.aiHandoffOnInterest && decision.intent === 'interested') {
          db.update(emailThreads).set({ mode: 'human', needsHuman: true }).where(eq(emailThreads.id, thread.id)).run()
        }
        db.update(leads).set({ intent: decision.intent }).where(eq(leads.id, lead.id)).run()
        answered++
      }
      if (decision.intent === 'needs_human' && !decision.reply.trim()) flagEmailNeedsHuman(db, thread.id)
    } catch (err) {
      console.error(`Email reply for thread ${thread.id} failed:`, err)
      markHandled()
      flagEmailNeedsHuman(db, thread.id)
    }
  }
  return answered
}
