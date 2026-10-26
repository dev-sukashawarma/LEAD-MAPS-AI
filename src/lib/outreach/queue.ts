import { and, count, desc, eq, gte, inArray, min, type SQL } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { leads, outbox } from '@/lib/db/schema'
import { getSettings } from '@/lib/settings/repo'
import { connectedAccounts } from '@/lib/wa-accounts/repo'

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
export const RECENT_QUEUE_ITEMS = 8

function recentOutbox(db: Db): QueueItem[] {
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
    .orderBy(desc(outbox.id))
    .limit(RECENT_QUEUE_ITEMS)
    .all()
}

export type OutreachStatus = OutreachQueue & {
  recent: QueueItem[]
  dailyCap: number
  paused: boolean
  pauseReason: string | null
  /** When the next first message may go out, or null when nothing is queued. */
  nextSendAt: Date | null
  startHour: number
  sendAnytime: boolean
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
    dailyCap: s.dailyCap * Math.max(1, accounts.length),
    paused: s.globalPause,
    pauseReason: s.pauseReason,
    nextSendAt,
    startHour: s.startHour,
    sendAnytime: s.sendAnytime,
    endHour: s.endHour,
  }
}
