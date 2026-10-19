import tzlookup from '@photostructure/tz-lookup'
import { and, desc, eq, inArray } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { leads, searchResults, searches, type Lead } from '@/lib/db/schema'
import { normalizePhone } from '@/lib/phone/normalize'

function timezoneFor(lat: number | null, lng: number | null): string | null {
  if (lat === null || lng === null) return null
  try {
    return tzlookup(lat, lng)
  } catch {
    return null
  }
}

export function saveLeads(db: Db, searchId: number, placeIds: string[]): { saved: number } {
  const search = db.select().from(searches).where(eq(searches.id, searchId)).get()
  if (!search || placeIds.length === 0) return { saved: 0 }

  const rows = db
    .select()
    .from(searchResults)
    .where(and(eq(searchResults.searchId, searchId), inArray(searchResults.placeId, placeIds)))
    .all()

  let saved = 0
  for (const r of rows) {
    const phone = normalizePhone(r.phoneRaw, search.country)
    const waStatus = !phone.e164
      ? 'no_phone'
      : phone.type === 'fixed_line'
        ? 'skipped_landline'
        : 'new'
    const result = db
      .insert(leads)
      .values({
        placeId: r.placeId,
        name: r.name,
        address: r.address,
        category: r.category,
        city: r.city,
        country: search.country,
        lat: r.lat,
        lng: r.lng,
        timezone: timezoneFor(r.lat, r.lng),
        phoneE164: phone.e164,
        phoneType: phone.type,
        website: r.website,
        waStatus,
        sourceSearchId: searchId,
      })
      .onConflictDoNothing({ target: leads.placeId })
      .run()
    saved += result.changes
  }
  return { saved }
}

export function listLeads(db: Db): Lead[] {
  return db.select().from(leads).orderBy(desc(leads.id)).all()
}