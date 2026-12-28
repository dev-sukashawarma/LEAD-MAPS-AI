import { and, eq, exists, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import type { Db } from '@/lib/db/client'
import { conversations, jobs, leads, messages } from '@/lib/db/schema'

/** ChatGercep usually answers within a minute; a lead that waits longer than this needs a person. */
export const ANSWER_GRACE_MS = 5 * 60_000

/**
 * Chats ChatGercep answers: nothing is sent here. The job of a lead message only waits for the answer to be
 * reported; when none comes in time, or the owner has taken the chat over, the chat is flagged for a person.
 * Needs neither an AI key nor a connected number. Returns how many chats were flagged.
 */
export function watchHandedChats(db: Db, now: Date = new Date()): number {
  // Answered: someone wrote to the lead after this message. SendWia can report an answer before its question, so its
  // time decides; what this app sent itself counts by order too, as this computer's clock may differ from SendWia's.
  const later = alias(messages, 'later')
  const answer = db
    .select({ id: later.id })
    .from(later)
    .where(
      and(
        eq(later.conversationId, messages.conversationId),
        eq(later.direction, 'out'),
        ne(later.author, 'template'),
        or(isNull(later.status), ne(later.status, 'failed')),
        or(gt(later.createdAt, messages.createdAt), and(ne(later.author, 'chatgercep'), gt(later.id, messages.id))),
      ),
    )
  const waiting = db
    .select({
      jobId: jobs.id,
      /** When this app learned of the message: after an outage its answer may still be on the way. */
      heardAt: jobs.createdAt,
      conversationId: conversations.id,
      mode: conversations.mode,
      leadStatus: leads.status,
      answered: sql<number>`${exists(answer)}`,
    })
    .from(jobs)
    .innerJoin(messages, eq(messages.id, sql`json_extract(${jobs.payload}, '$.messageId')`))
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(leads, eq(leads.id, conversations.leadId))
    .where(and(eq(jobs.status, 'pending'), eq(conversations.handledBy, 'chatgercep')))
    .all()
  if (waiting.length === 0) return 0

  const stillWaiting = (w: (typeof waiting)[number]) => !w.answered && w.leadStatus === 'active'
  const settled = waiting.filter((w) => !stillWaiting(w) || w.mode === 'human' || now.getTime() - w.heardAt.getTime() >= ANSWER_GRACE_MS)
  if (settled.length === 0) return 0
  const unanswered = [...new Set(settled.filter(stillWaiting).map((w) => w.conversationId))]
  db.transaction((tx) => {
    if (unanswered.length > 0) tx.update(conversations).set({ needsHuman: true }).where(inArray(conversations.id, unanswered)).run()
    tx.update(jobs).set({ status: 'done' }).where(inArray(jobs.id, settled.map((w) => w.jobId))).run()
  })
  return unanswered.length
}
