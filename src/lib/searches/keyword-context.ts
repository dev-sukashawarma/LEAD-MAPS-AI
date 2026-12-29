import { and, count, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { KeywordContext } from '@/lib/ai/keywords'
import type { Db } from '@/lib/db/client'
import { conversations, leads, searches, type Outlet } from '@/lib/db/schema'
import { getSettings } from '@/lib/settings/repo'

const MAX_CATEGORIES = 20
const MAX_SEARCHES = 20

export type KeywordRequest = {
  goal: string
  country: string
  outlet?: Outlet
  radiusKm?: number | null
  city?: string | null
  district?: string | null
  avoid: string[]
}

/** How each kind of place reacted to our messages, counted in the database. */
function reactions(db: Db): KeywordContext['reactions'] {
  const contacted = count()
  return db
    .select({
      category: sql<string>`${leads.category}`,
      contacted,
      replied: sql<number>`sum(${conversations.lastInboundAt} is not null)`,
      interested: sql<number>`sum(coalesce(${leads.intent} = 'interested', 0))`,
      optedOut: sql<number>`sum(${leads.status} = 'opted_out')`,
    })
    .from(conversations)
    .innerJoin(leads, eq(leads.id, conversations.leadId))
    .where(and(eq(leads.kind, 'business'), isNotNull(leads.category)))
    .groupBy(leads.category)
    .orderBy(desc(contacted), leads.category)
    .limit(MAX_CATEGORIES)
    .all()
}

/** What was searched in the same area before, newest first. */
function searchedBefore(db: Db, { outlet, city }: KeywordRequest): KeywordContext['searched'] {
  const rows = db
    .select({ id: searches.id, keyword: searches.keyword, found: searches.resultCount })
    .from(searches)
    .where(
      and(
        eq(searches.kind, 'business'),
        eq(searches.status, 'done'),
        outlet ? sql`json_extract(${searches.outlet}, '$.name') = ${outlet.name}` : city ? eq(searches.city, city) : sql`${searches.city} is null and ${searches.outlet} is null`,
      ),
    )
    .orderBy(desc(searches.id))
    .limit(MAX_SEARCHES)
    .all()
  if (rows.length === 0) return []
  const saved = new Map(
    db
      .select({ id: leads.sourceSearchId, n: count() })
      .from(leads)
      .where(inArray(leads.sourceSearchId, rows.map((r) => r.id)))
      .groupBy(leads.sourceSearchId)
      .all()
      .map((r) => [r.id, r.n]),
  )
  return rows.map((r) => ({ keyword: r.keyword, found: r.found, saved: saved.get(r.id) ?? 0 }))
}

const dateFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric' })

export function keywordContext(db: Db, req: KeywordRequest, now: Date = new Date()): KeywordContext {
  const { productInfo, aiInstructions } = getSettings(db)
  const { outlet, city, district, radiusKm, country } = req
  return {
    goal: req.goal,
    brief: [productInfo, aiInstructions].map((t) => t.trim()).filter(Boolean).join('\n\n'),
    country,
    outlet: outlet?.name ?? null,
    area: outlet
      ? `within ${radiusKm ?? 2} km of the outlet${outlet.address ? ` at ${outlet.address}` : ` at ${outlet.lat}, ${outlet.lng}`}`
      : [district ? `Kecamatan ${district}` : null, city ?? 'the whole country'].filter(Boolean).join(', '),
    reactions: reactions(db),
    searched: searchedBefore(db, req),
    avoid: req.avoid,
    today: dateFormat.format(now),
  }
}
