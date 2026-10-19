import { and, count, eq, gte, inArray, type SQL } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { outbox } from '@/lib/db/schema'

export type OutreachQueue = { pending: number; sentLast24h: number; failed: number }

export function getOutreachQueue(db: Db, now: Date = new Date()): OutreachQueue {
  const countWhere = (where: SQL | undefined) => db.select({ n: count() }).from(outbox).where(where).get()?.n ?? 0
  return {
    pending: countWhere(inArray(outbox.status, ['pending', 'sending'])),
    sentLast24h: countWhere(and(eq(outbox.status, 'sent'), gte(outbox.sentAt, new Date(now.getTime() - 24 * 60 * 60_000)))),
    failed: countWhere(eq(outbox.status, 'failed')),
  }
}
