import { desc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { leads } from '@/lib/db/schema'
import { defaultEnrichDeps, enrichWebsite, isSocialProfile, type EnrichDeps } from './website'

/** Looks up email/LinkedIn for a few leads per call; returns how many were processed. */
export async function processEnrichment(db: Db, deps: EnrichDeps = defaultEnrichDeps, limit = 3): Promise<number> {
  const pending = db
    .select({ id: leads.id, website: leads.website })
    .from(leads)
    .where(eq(leads.enrichStatus, 'pending'))
    // Newest first: freshly saved leads are the ones the user is looking at.
    .orderBy(desc(leads.id))
    .limit(limit)
    .all()

  for (const lead of pending) {
    if (!lead.website || isSocialProfile(lead.website)) {
      db.update(leads).set({ enrichStatus: 'none' }).where(eq(leads.id, lead.id)).run()
      continue
    }
    try {
      const found = await enrichWebsite(lead.website, deps)
      db.update(leads)
        .set({ email: found.email, linkedin: found.linkedin, siteDescription: found.description, enrichStatus: 'done' })
        .where(eq(leads.id, lead.id))
        .run()
    } catch {
      db.update(leads).set({ enrichStatus: 'failed' }).where(eq(leads.id, lead.id)).run()
    }
  }
  return pending.length
}
