import { and, asc, count, desc, eq, gte, inArray, isNotNull, min, sql, type SQL } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { emailMessages, emailOutbox, emailThreads, leads, type EmailMessage, type EmailThread, type Lead } from '@/lib/db/schema'
import { RECENT_QUEUE_ITEMS, type QueueItem } from '@/lib/outreach/queue'
import { getSettings } from '@/lib/settings/repo'
import type { EmailSender } from './sender'

const DAY_MS = 24 * 60 * 60_000

/** Leads that can get a first email: an address, never emailed, and not opted out. */
export function listEmailCandidates(db: Db): Lead[] {
  return db
    .select()
    .from(leads)
    .where(and(eq(leads.emailStatus, 'new'), eq(leads.status, 'active'), isNotNull(leads.email)))
    .orderBy(desc(leads.id))
    .all()
}

/** Queues the chosen leads for an AI-written first email; ineligible leads are skipped. */
export function startEmailOutreach(
  db: Db,
  leadIds: number[],
  instructions: string | null,
  now: Date = new Date(),
): { queued: number; skipped: number } {
  return db.transaction((tx) => {
    const rows = leadIds.length > 0 ? tx.select().from(leads).where(inArray(leads.id, leadIds)).all() : []
    let queued = 0
    for (const lead of rows) {
      if (lead.status !== 'active' || lead.emailStatus !== 'new' || !lead.email) continue
      const result = tx
        .insert(emailOutbox)
        .values({ leadId: lead.id, instructions, sendAfter: now })
        .onConflictDoNothing()
        .run()
      if (result.changes > 0) {
        queued++
        tx.update(leads).set({ emailStatus: 'queued' }).where(eq(leads.id, lead.id)).run()
      }
    }
    return { queued, skipped: leadIds.length - queued }
  })
}

export type EmailQueueStatus = {
  recent: QueueItem[]
  pending: number
  sentLast24h: number
  failed: number
  dailyCap: number
  paused: boolean
  nextSendAt: Date | null
  startHour: number
  sendAnytime: boolean
  endHour: number
}

export function getEmailQueueStatus(db: Db, now: Date = new Date()): EmailQueueStatus {
  const countWhere = (where: SQL | undefined) => db.select({ n: count() }).from(emailOutbox).where(where).get()?.n ?? 0
  const s = getSettings(db)
  const pending = countWhere(inArray(emailOutbox.status, ['pending', 'sending']))
  const earliest = db.select({ at: min(emailOutbox.sendAfter) }).from(emailOutbox).where(eq(emailOutbox.status, 'pending')).get()?.at
  return {
    recent: db
      .select({
        id: emailOutbox.id,
        leadName: leads.name,
        status: emailOutbox.status,
        sendAfter: emailOutbox.sendAfter,
        sentAt: emailOutbox.sentAt,
        lastError: emailOutbox.lastError,
      })
      .from(emailOutbox)
      .innerJoin(leads, eq(emailOutbox.leadId, leads.id))
      .orderBy(desc(emailOutbox.id))
      .limit(RECENT_QUEUE_ITEMS)
      .all(),
    pending,
    sentLast24h: countWhere(and(eq(emailOutbox.status, 'sent'), gte(emailOutbox.sentAt, new Date(now.getTime() - DAY_MS)))),
    failed: countWhere(eq(emailOutbox.status, 'failed')),
    dailyCap: s.emailDailyCap,
    paused: s.emailPaused,
    nextSendAt:
      pending > 0
        ? new Date(Math.max(now.getTime(), s.emailNextAllowedAt ?? 0, earliest ? new Date(earliest).getTime() : 0))
        : null,
    startHour: s.startHour,
    sendAnytime: s.sendAnytime,
    endHour: s.endHour,
  }
}

export function addEmailMessage(
  db: Db,
  msg: Omit<typeof emailMessages.$inferInsert, 'id' | 'createdAt'>,
  now: Date = new Date(),
): EmailMessage {
  const row = db.insert(emailMessages).values({ ...msg, createdAt: now }).returning().get()
  const touch: Partial<EmailThread> = { updatedAt: now }
  if (msg.direction === 'in') touch.lastInboundAt = now
  db.update(emailThreads).set(touch).where(eq(emailThreads.id, msg.threadId)).run()
  return row
}

/**
 * True when a person has to step in: the AI handed over, or the lead's latest email is
 * unanswered and the AI will not answer it (autoresponder mail, AI replies off, taken over).
 */
export function threadNeedsReply(
  thread: Pick<EmailThread, 'needsHuman' | 'mode'>,
  last: Pick<EmailMessage, 'direction' | 'status'> | undefined,
  aiAutoReply: boolean,
): boolean {
  if (thread.needsHuman) return true
  if (last?.direction !== 'in') return false
  return thread.mode === 'human' || !aiAutoReply || last.status === 'handled'
}

function lastMessage(db: Db, threadId: number): EmailMessage | undefined {
  return db.select().from(emailMessages).where(eq(emailMessages.threadId, threadId)).orderBy(desc(emailMessages.id)).get()
}

/** Same shape as the WhatsApp conversation list, so the Inbox UI can show both. */
export function listEmailThreads(db: Db) {
  const { aiAutoReply: autoReply, aiStopped } = getSettings(db)
  const aiAutoReply = autoReply && !aiStopped
  return db
    .select({ thread: emailThreads, lead: leads })
    .from(emailThreads)
    .innerJoin(leads, eq(emailThreads.leadId, leads.id))
    .orderBy(desc(emailThreads.updatedAt))
    .all()
    .map(({ thread, lead }) => {
      const last = lastMessage(db, thread.id)
      return {
        ...thread,
        leadName: lead.name,
        leadContact: lead.email,
        intent: lead.intent,
        optedOut: lead.status === 'opted_out',
        lastMessage: last?.body ?? null,
        needsReply: threadNeedsReply(thread, last, aiAutoReply),
      }
    })
}

export function getEmailThreadDetail(db: Db, id: number) {
  const row = db
    .select({ thread: emailThreads, lead: leads })
    .from(emailThreads)
    .innerJoin(leads, eq(emailThreads.leadId, leads.id))
    .where(eq(emailThreads.id, id))
    .get()
  if (!row) return null
  const list = db.select().from(emailMessages).where(eq(emailMessages.threadId, id)).orderBy(asc(emailMessages.id)).all()
  const { aiAutoReply: autoReply, aiStopped } = getSettings(db)
  const aiAutoReply = autoReply && !aiStopped
  return {
    conversation: row.thread,
    lead: { ...row.lead, contact: row.lead.email },
    messages: list,
    canReply: row.lead.status === 'active' && Boolean(row.lead.email),
    needsReply: threadNeedsReply(row.thread, list.at(-1), aiAutoReply),
  }
}

export function setEmailThreadMode(db: Db, id: number, mode: 'ai' | 'human'): void {
  db.update(emailThreads)
    .set(mode === 'ai' ? { mode, needsHuman: false } : { mode })
    .where(eq(emailThreads.id, id))
    .run()
}

export function flagEmailNeedsHuman(db: Db, id: number): void {
  db.update(emailThreads).set({ needsHuman: true }).where(eq(emailThreads.id, id)).run()
}

/** Removes the thread from the app (not from the mailbox). The lead stays contacted. */
export function deleteEmailThread(db: Db, id: number): boolean {
  return db.delete(emailThreads).where(eq(emailThreads.id, id)).run().changes > 0
}

/** "Re: <subject>" for replies, without stacking Re: prefixes. */
export function replySubject(subject: string): string {
  return /^re:/i.test(subject.trim()) ? subject.trim() : `Re: ${subject.trim()}`
}

/** Message-IDs of the thread, newest last, for the References header. */
export function threadReferences(db: Db, threadId: number): string[] {
  return db
    .select({ id: emailMessages.messageId })
    .from(emailMessages)
    .where(and(eq(emailMessages.threadId, threadId), isNotNull(emailMessages.messageId)))
    .orderBy(asc(emailMessages.id))
    .all()
    .map((r) => r.id as string)
}

/** Sends an email in the thread (AI or manual) and records it. */
export async function sendInThread(
  db: Db,
  sender: EmailSender,
  threadId: number,
  body: string,
  author: 'ai' | 'human',
  now: Date = new Date(),
): Promise<EmailMessage> {
  const row = db
    .select({ thread: emailThreads, lead: leads })
    .from(emailThreads)
    .innerJoin(leads, eq(emailThreads.leadId, leads.id))
    .where(eq(emailThreads.id, threadId))
    .get()
  if (!row?.lead.email) throw new Error('Lead tidak punya alamat email')
  const references = threadReferences(db, threadId)
  const subject = replySubject(row.thread.subject)
  const { messageId } = await sender.send({
    to: row.lead.email,
    subject,
    text: body,
    inReplyTo: references.at(-1) ?? null,
    references,
  })
  return addEmailMessage(db, { threadId, direction: 'out', author, subject, body, messageId, status: 'sent' }, now)
}

/** Manual reply from the Email AI page. */
export async function sendManualEmailReply(
  db: Db,
  sender: EmailSender | null,
  threadId: number,
  body: string,
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!sender) return { ok: false, error: 'Akun email belum dipasang' }
  try {
    await sendInThread(db, sender, threadId, body, 'human', now)
  } catch (err) {
    return { ok: false, error: `Gagal mengirim email: ${err instanceof Error ? err.message : String(err)}` }
  }
  // The handoff is dealt with; the AI answers the lead's next email unless the thread was taken over.
  db.update(emailThreads).set({ needsHuman: false }).where(eq(emailThreads.id, threadId)).run()
  return { ok: true }
}

/** Instructions for this lead's emails: the batch brief, else the global brief. */
export function emailInstructions(thread: Pick<EmailThread, 'instructions'>, fallback: string): string {
  return thread.instructions?.trim() ? thread.instructions : fallback
}

/** Lead whose saved email matches the sender of an incoming message. */
export function leadByEmail(db: Db, address: string): Lead | undefined {
  return db
    .select()
    .from(leads)
    .where(sql`lower(${leads.email}) = ${address.toLowerCase()}`)
    .get()
}
