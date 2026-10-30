import { and, asc, count, desc, eq, gte, inArray, isNull, min, or, type SQL } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { leads, outbox } from '@/lib/db/schema'
import { getSettings } from '@/lib/settings/repo'
import { connectedAccounts } from '@/lib/wa-accounts/repo'

const DAY_MS = 24 * 60 * 60_000

export type OutreachQueue = { pending: number; sentLast24h: number; failed: number }

export function getOutreachQueue(db: Db, now: Date = new Date()): OutreachQueue {
  const countWhere = (where: SQL | undefined) => db.select({ n: count() }).from(outbox).where(where).get()?.n ?? 0
  return {
    pending: countWhere(inArray(outbox.status, ['pending', 'sending'])),
    sentLast24h: countWhere(and(eq(outbox.status, 'sent'), gte(outbox.sentAt, new Date(now.getTime() - 24 * 60 * 60_000)))),
    failed: countWhere(eq(outbox.status, 'failed')),
  }
}

/** One first message in the queue, for the progress list under "Mulai chat/email AI". */
export type QueueItem = {
  id: number
  leadName: string
  status: 'pending' | 'sending' | 'sent' | 'failed'
  sendAfter: Date
  sentAt: Date | null
  lastError: string | null
}

/** How many recent queue items the progress list shows. */
export const RECENT_QUEUE_ITEMS = 50

function recentOutbox(db: Db): QueueItem[] {
  const sending = db
    .select({
      id: outbox.id,
      leadName: leads.name,
      status: outbox.status,
      sendAfter: outbox.sendAfter,
      sentAt: outbox.sentAt,
      lastError: outbox.lastError,
    })
    .from(outbox)
    .innerJoin(leads, eq(outbox.leadId, leads.id))
    .where(eq(outbox.status, 'sending'))
    .all()

  const finished = db
    .select({
      id: outbox.id,
      leadName: leads.name,
      status: outbox.status,
      sendAfter: outbox.sendAfter,
      sentAt: outbox.sentAt,
      lastError: outbox.lastError,
    })
    .from(outbox)
    .innerJoin(leads, eq(outbox.leadId, leads.id))
    .where(inArray(outbox.status, ['sent', 'failed']))
    .orderBy(desc(outbox.id))
    .limit(6)
    .all()

  const remaining = Math.max(2, RECENT_QUEUE_ITEMS + 4 - sending.length - finished.length)
  const nextPending = db
    .select({
      id: outbox.id,
      leadName: leads.name,
      status: outbox.status,
      sendAfter: outbox.sendAfter,
      sentAt: outbox.sentAt,
      lastError: outbox.lastError,
    })
    .from(outbox)
    .innerJoin(leads, eq(outbox.leadId, leads.id))
    .where(eq(outbox.status, 'pending'))
    .orderBy(asc(outbox.sendAfter), asc(outbox.id))
    .limit(remaining)
    .all()

  return [...sending, ...finished, ...nextPending]
}

function failedOutbox(db: Db): QueueItem[] {
  return db
    .select({
      id: outbox.id,
      leadName: leads.name,
      status: outbox.status,
      sendAfter: outbox.sendAfter,
      sentAt: outbox.sentAt,
      lastError: outbox.lastError,
    })
    .from(outbox)
    .innerJoin(leads, eq(outbox.leadId, leads.id))
    .where(eq(outbox.status, 'failed'))
    .orderBy(desc(outbox.id))
    .limit(30)
    .all()
}

export type OutreachStatus = OutreachQueue & {
  recent: QueueItem[]
  failedItems: QueueItem[]
  dailyCap: number
  paused: boolean
  pauseReason: string | null
  /** When the next first message may go out, or null when nothing is queued. */
  nextSendAt: Date | null
  startHour: number
  sendAnytime: boolean
  endHour: number
  /** No daily cap: only the delay between messages paces them. */
  unlimited: boolean
  /** When the last queued opener should go out, if sending runs around the clock; else null. */
  estimatedDoneAt: Date | null
  /** Every number with queued openers has reached its daily cap: sending resumes then. */
  cappedUntil: Date | null
}

/**
 * When the daily cap holds every number that still has openers queued, the earliest moment
 * one of them may send again (24 hours after its oldest send in the window); else null.
 */
function cappedUntil(db: Db, now: Date): Date | null {
  const s = getSettings(db)
  if (s.unlimitedDaily) return null
  const accounts = connectedAccounts(db)
  const fallback = accounts[0]?.id ?? null
  const senders = new Set(
    db
      .selectDistinct({ waAccountId: outbox.waAccountId })
      .from(outbox)
      .where(eq(outbox.status, 'pending'))
      .all()
      .map((r) => r.waAccountId ?? fallback),
  )
  if (senders.size === 0) return null
  const since = new Date(now.getTime() - DAY_MS)
  let resume: number | null = null
  for (const sender of senders) {
    const fromSender =
      sender === null ? undefined : sender === fallback ? or(eq(outbox.waAccountId, sender), isNull(outbox.waAccountId)) : eq(outbox.waAccountId, sender)
    const sent = db
      .select({ sentAt: outbox.sentAt })
      .from(outbox)
      .where(and(eq(outbox.status, 'sent'), gte(outbox.sentAt, since), fromSender))
      .orderBy(asc(outbox.sentAt))
      .all()
    if (sent.length < s.dailyCap) return null // this number can still send today
    const at = sent[sent.length - s.dailyCap].sentAt!.getTime() + DAY_MS
    resume = resume === null ? at : Math.min(resume, at)
  }
  return resume === null ? null : new Date(resume)
}

/**
 * When the queue should be empty: each number sends its share one delay apart, starting
 * when it is next free. A daily cap adds a day for every full day's worth of messages.
 */
function estimateDone(db: Db, now: Date): Date | null {
  const s = getSettings(db)
  if (!s.sendAnytime) return null
  const accounts = connectedAccounts(db)
  const fallback = accounts[0]?.id ?? null
  const pending = db
    .select({ waAccountId: outbox.waAccountId, n: count() })
    .from(outbox)
    .where(eq(outbox.status, 'pending'))
    .groupBy(outbox.waAccountId)
    .all()
  if (pending.length === 0) return null
  const perSender = new Map<number | null, number>()
  for (const row of pending) {
    const sender = row.waAccountId ?? fallback
    perSender.set(sender, (perSender.get(sender) ?? 0) + row.n)
  }
  const delayMs = ((s.minDelaySec + s.maxDelaySec) / 2) * 1000
  let done = now.getTime()
  for (const [sender, n] of perSender) {
    const freeAt = sender === null ? (s.nextAllowedAt ?? 0) : (accounts.find((a) => a.id === sender)?.nextAllowedAt?.getTime() ?? 0)
    const extraDays = s.unlimitedDaily ? 0 : Math.floor((n - 1) / Math.max(1, s.dailyCap))
    done = Math.max(done, Math.max(now.getTime(), freeAt) + (n - 1) * delayMs + extraDays * DAY_MS)
  }
  return new Date(done)
}

export function getOutreachStatus(db: Db, now: Date = new Date()): OutreachStatus {
  const queue = getOutreachQueue(db, now)
  const s = getSettings(db)
  const earliest = db
    .select({ at: min(outbox.sendAfter) })
    .from(outbox)
    .where(eq(outbox.status, 'pending'))
    .get()?.at
  let nextSendAt: Date | null = null
  // With several numbers, the soonest one free sets the pace and each adds its own daily cap.
  const accounts = connectedAccounts(db)
  const paceAt = accounts.length
    ? Math.min(...accounts.map((a) => a.nextAllowedAt?.getTime() ?? 0))
    : (s.nextAllowedAt ?? 0)
  if (queue.pending > 0) {
    const times = [now.getTime(), paceAt, earliest ? new Date(earliest).getTime() : 0]
    nextSendAt = new Date(Math.max(...times))
  }
  return {
    ...queue,
    recent: recentOutbox(db),
    failedItems: failedOutbox(db),
    dailyCap: s.dailyCap * Math.max(1, accounts.length),
    paused: s.globalPause,
    pauseReason: s.pauseReason,
    nextSendAt,
    startHour: s.startHour,
    sendAnytime: s.sendAnytime,
    endHour: s.endHour,
    unlimited: s.unlimitedDaily,
    estimatedDoneAt: queue.pending > 0 ? estimateDone(db, now) : null,
    cappedUntil: queue.pending > 0 ? cappedUntil(db, now) : null,
  }
}
