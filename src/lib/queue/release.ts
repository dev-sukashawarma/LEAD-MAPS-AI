import { and, eq, gt } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { emailOutbox, outbox } from '@/lib/db/schema'

/**
 * After the sending hours change, queued first messages that were pushed to the next working
 * morning are due again right away; the worker defers any that are still outside the new hours.
 */
export function releaseDeferredSends(db: Db, now: Date = new Date()): number {
  const wa = db.update(outbox).set({ sendAfter: now }).where(and(eq(outbox.status, 'pending'), gt(outbox.sendAfter, now))).run()
  const email = db
    .update(emailOutbox)
    .set({ sendAfter: now })
    .where(and(eq(emailOutbox.status, 'pending'), gt(emailOutbox.sendAfter, now)))
    .run()
  return wa.changes + email.changes
}
