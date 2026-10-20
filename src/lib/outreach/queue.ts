import { and, count, eq, gte, inArray, min, type SQL } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { outbox } from '@/lib/db/schema'
import { getSettings } from '@/lib/settings/repo'

export type OutreachQueue = { pending: number; sentLast24h: number; failed: number }

export function getOutreachQueue(db: Db, now: Date = new Date()): OutreachQueue {
  const countWhere = (where: SQL | undefined) => db.select({ n: count() }).from(outbox).where(where).get()?.n ?? 0
  return {
    pending: countWhere(inArray(outbox.status, ['pending', 'sending'])),
    sentLast24h: countWhere(and(eq(outbox.status, 'sent'), gte(outbox.sentAt, new Date(now.getTime() - 24 * 60 * 60_000)))),
    failed: countWhere(eq(outbox.status, 'failed')),
  }
}

export type OutreachStatus = OutreachQueue & {
  dailyCap: number
  paused: boolean
  pauseReason: string | null
  /** When the next first message may go out, or null when nothing is queued. */
  nextSendAt: Date | null
  startHour: number
  endHour: number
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
  if (queue.pending > 0) {
    const times = [now.getTime(), s.nextAllowedAt ?? 0, earliest ? new Date(earliest).getTime() : 0]
    nextSendAt = new Date(Math.max(...times))
  }
  return {
    ...queue,
    dailyCap: s.dailyCap,
    paused: s.globalPause,
    pauseReason: s.pauseReason,
    nextSendAt,
    startHour: s.startHour,
    endHour: s.endHour,
  }
}
