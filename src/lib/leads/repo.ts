import tzlookup from '@photostructure/tz-lookup'
import { and, count, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { leads, searchResults, searches, type Lead } from '@/lib/db/schema'
import { isSocialProfile } from '@/lib/enrich/website'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { KIND_LABELS, OPTED_OUT_LABEL, WA_STATUS_LABELS } from './labels'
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
        district: r.district,
        country: search.country,
        lat: r.lat,
        lng: r.lng,
        timezone: timezoneFor(r.lat, r.lng),
        phoneE164: phone.e164,
        phoneType: phone.type,
        website: r.website,
        rating: r.rating,
        ratingCount: r.ratingCount,
        summary: r.summary,
        kind: search.kind,
        investorCheck: r.investorCheck,
        investorReason: r.investorReason,
        enrichStatus: r.website && !isSocialProfile(r.website) ? 'pending' : 'none',
        waStatus,
        sourceSearchId: searchId,
      })
      .onConflictDoNothing({ target: leads.placeId })
      .run()
    saved += result.changes
  }
  return { saved }
}

export type LeadKindFilter = Lead['kind'] | 'all'

/** Leads of one kind that match `q` in any column of the Lead Tersimpan table. */
function leadFilter(kind: LeadKindFilter, q?: string): SQL | undefined {
  const conditions: SQL[] = []
  if (kind !== 'all') conditions.push(eq(leads.kind, kind))
  const term = q?.trim()
  if (term) conditions.push(searchCondition(term))
  return conditions.length > 0 ? and(...conditions) : undefined
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`)
const like = (field: AnySQLiteColumn, pattern: string) => sql`${field} like ${pattern} escape '\\'`

/**
 * Matches what a row shows: the text columns (Bisnis, kategori, Kota, Telepon, Website, Email,
 * LinkedIn), the Jenis and Status WA labels, the Rating as written, and phones typed as 08...
 */
function searchCondition(term: string): SQL {
  const lower = term.toLowerCase()
  const contains = `%${escapeLike(term)}%`
  const matches: SQL[] = [
    leads.name,
    leads.category,
    leads.city,
    leads.district,
    leads.phoneE164,
    leads.website,
    leads.email,
    leads.linkedin,
  ].map((field) => like(field, contains))

  for (const [kind, label] of Object.entries(KIND_LABELS)) {
    if (label.toLowerCase().includes(lower)) matches.push(eq(leads.kind, kind as Lead['kind']))
  }
  // An opted-out lead shows "Minta berhenti" instead of its WhatsApp status.
  for (const [status, label] of Object.entries(WA_STATUS_LABELS)) {
    if (label.toLowerCase().includes(lower)) {
      matches.push(and(eq(leads.waStatus, status as Lead['waStatus']), eq(leads.status, 'active'))!)
    }
  }
  if (OPTED_OUT_LABEL.toLowerCase().includes(lower)) matches.push(eq(leads.status, 'opted_out'))

  // Rating as shown, "4,6" or "4.6": a prefix of the stored number ("5" finds 5.0).
  if (/^\d([.,]\d?)?$/.test(term)) {
    matches.push(sql`cast(${leads.rating} as text) like ${`${term.replace(',', '.')}%`}`)
  }
  // Phones are stored as +62...; let "0812 3456" or "+62 812-3456" find them too.
  const digits = term.replace(/[\s-]/g, '')
  if (/^0\d{3,}$/.test(digits)) matches.push(like(leads.phoneE164, `%62${digits.slice(1)}%`))
  else if (/^\+?\d{4,}$/.test(digits)) matches.push(like(leads.phoneE164, `%${digits.replace('+', '')}%`))

  return or(...matches)!
}

export function listLeads(db: Db, kind: LeadKindFilter = 'all', q?: string): Lead[] {
  return db.select().from(leads).where(leadFilter(kind, q)).orderBy(desc(leads.id)).all()
}

export type LeadPage = { rows: Lead[]; total: number; page: number; pages: number; pageSize: number }

/** One page of leads, newest first; an out-of-range page is clamped to the last one. */
export function pageLeads(
  db: Db,
  { kind = 'all', q, page = 1, pageSize = 15 }: { kind?: LeadKindFilter; q?: string; page?: number; pageSize?: number },
): LeadPage {
  const where = leadFilter(kind, q)
  const total = db.select({ n: count() }).from(leads).where(where).get()?.n ?? 0
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pages)
  const rows = db
    .select()
    .from(leads)
    .where(where)
    .orderBy(desc(leads.id))
    .limit(pageSize)
    .offset((current - 1) * pageSize)
    .all()
  return { rows, total, page: current, pages, pageSize }
}

export function countPendingEnrichment(db: Db): number {
  return db.select({ n: count() }).from(leads).where(eq(leads.enrichStatus, 'pending')).get()?.n ?? 0
}

export function countLeadsByKind(db: Db): Record<LeadKindFilter, number> {
  const rows = db.select({ kind: leads.kind, n: count() }).from(leads).groupBy(leads.kind).all()
  const byKind = Object.fromEntries(rows.map((r) => [r.kind, r.n]))
  const business = byKind.business ?? 0
  const investor = byKind.investor ?? 0
  return { all: business + investor, business, investor }
}
/**
 * Removes a saved lead with its chats, emails and queued messages. Opt-outs are kept, so a
 * number that asked not to be contacted stays protected if the lead is saved again.
 */
export function deleteLead(db: Db, id: number): boolean {
  return db.delete(leads).where(eq(leads.id, id)).run().changes > 0
}

/** Removes every lead in a tab and search (all leads when both are empty), like deleteLead. */
export function deleteLeads(db: Db, kind: LeadKindFilter = 'all', q?: string): number {
  return db.delete(leads).where(leadFilter(kind, q)).run().changes
}
