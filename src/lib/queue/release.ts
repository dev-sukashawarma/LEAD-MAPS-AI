import { and, eq, gt } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { emailOutbox, outbox, waAccounts } from '@/lib/db/schema'
import { updateSettings } from '@/lib/settings/repo'

/**
 * After the sending hours or daily cap changes, queued first messages that were pushed to the next working
 * morning or capped are due again right away; the worker defers any that are still outside the new hours.
 */
export function releaseDeferredSends(db: Db, now: Date = new Date()): number {
  const wa = db.update(outbox).set({ sendAfter: now }).where(and(eq(outbox.status, 'pending'), gt(outbox.sendAfter, now))).run()
  const email = db
    .update(emailOutbox)
    .set({ sendAfter: now })
    .where(and(eq(emailOutbox.status, 'pending'), gt(emailOutbox.sendAfter, now)))
    .run()
  db.update(waAccounts).set({ nextAllowedAt: null }).run()
  updateSettings(db, { nextAllowedAt: null })
  return wa.changes + email.changes
}
