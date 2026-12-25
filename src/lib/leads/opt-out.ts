import { eq, or } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { leads, optOuts, type Lead } from '@/lib/db/schema'

/**
 * The person behind this number does not want to be messaged: no opener, reply or campaign reaches them
 * again, also not through another lead with the same number.
 */
export function markOptedOut(db: Db, lead: { id: number; phoneE164: NonNullable<Lead['phoneE164']> }, reason: string, now: Date = new Date()): void {
  db.insert(optOuts).values({ phoneE164: lead.phoneE164, reason, createdAt: now }).onConflictDoNothing().run()
  db.update(leads).set({ status: 'opted_out', intent: 'opt_out' }).where(or(eq(leads.id, lead.id), eq(leads.phoneE164, lead.phoneE164))).run()
}
