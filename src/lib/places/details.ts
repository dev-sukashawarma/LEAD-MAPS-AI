import { desc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { leads } from '@/lib/db/schema'
import type { PlacesClient } from './types'

/**
 * Fills in rating and Google description for a few leads saved before searches
 * returned them; returns how many were processed.
 */
export async function processLeadDetails(db: Db, places: PlacesClient, limit = 3): Promise<number> {
  if (!places.placeDetails) return 0
  const pending = db
    .select({ id: leads.id, placeId: leads.placeId })
    .from(leads)
    .where(eq(leads.detailsStatus, 'pending'))
    .orderBy(desc(leads.id))
    .limit(limit)
    .all()

  for (const lead of pending) {
    try {
      const d = await places.placeDetails(lead.placeId)
      db.update(leads)
        .set({
          rating: d.rating ?? null,
          ratingCount: d.userRatingCount ?? null,
          summary: d.editorialSummary?.text ?? null,
          detailsStatus: 'done',
          // Write the Tentang note again with the new facts.
          about: null,
        })
        .where(eq(leads.id, lead.id))
        .run()
    } catch (err) {
      console.error(`Lead ${lead.id} details failed:`, err)
      db.update(leads).set({ detailsStatus: 'failed' }).where(eq(leads.id, lead.id)).run()
    }
  }
  return pending.length
}
