import { asc, eq, inArray } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { searchResults, searches, type Search, type SearchResult } from '@/lib/db/schema'
import { listOutlets } from '@/lib/outlets/repo'
import { searchAround } from '@/lib/places/around'
import { describeSearchError } from '@/lib/places/errors'
import { sweepSearch } from '@/lib/places/sweep'
import type { City, NormalizedPlace, PlacesClient } from '@/lib/places/types'
import type { CreateSearchInput } from './input'
import { INVESTOR_EXCLUDED_NAMES, INVESTOR_EXCLUDED_TYPES } from './investor'

type NewSearch = Omit<CreateSearchInput, 'kind' | 'keywords' | 'district'> &
  Partial<Pick<CreateSearchInput, 'kind' | 'keywords' | 'district'>>

export function createSearch(db: Db, input: NewSearch): number {
  return db
    .insert(searches)
    .values({
      keyword: input.keyword,
      kind: input.kind ?? 'business',
      keywords: input.keywords ?? null,
      country: input.country,
      city: input.city,
      district: input.district ?? null,
      radiusM: input.radiusM,
      outlet: input.outlet ?? null,
      maxResults: input.maxResults,
    })
    .returning({ id: searches.id })
    .get().id
}

export function claimNextSearch(db: Db): number | null {
  const next = db
    .select({ id: searches.id })
    .from(searches)
    .where(inArray(searches.status, ['queued', 'running']))
    .orderBy(asc(searches.id))
    .get()
  if (!next) return null
  db.update(searches).set({ status: 'running' }).where(eq(searches.id, next.id)).run()
  return next.id
}

export async function runSearchJob(
  db: Db,
  id: number,
  deps: { places: PlacesClient; loadCities: (country: string) => City[] },
): Promise<void> {
  const search = db.select().from(searches).where(eq(searches.id, id)).get()
  if (!search) return

  try {
    const cities = deps.loadCities(search.country)
    const city = search.city ? cities.find((c) => c.name === search.city) : undefined
    if (search.city && !city) throw new Error(`Kota "${search.city}" tidak ditemukan`)

    const existingIds = new Set(
      db
        .select({ placeId: searchResults.placeId })
        .from(searchResults)
        .where(eq(searchResults.searchId, id))
        .all()
        .map((r) => r.placeId),
    )

    const save = (found: NormalizedPlace[]) => {
      db.insert(searchResults)
        .values(found.map((p) => ({ searchId: id, ...p })))
        .onConflictDoNothing()
        .run()
    }
    const investor = search.kind === 'investor'
    if (search.outlet) {
      const { count } = await searchAround(
        {
          center: search.outlet,
          radiusM: search.radiusM ?? 5_000,
          keywords: search.keywords?.length ? search.keywords : [search.keyword],
          excludeTypes: investor ? INVESTOR_EXCLUDED_TYPES : [],
          excludeNames: investor ? INVESTOR_EXCLUDED_NAMES : undefined,
          country: search.country,
          max: search.maxResults,
          existingIds,
          ownIds: new Set(listOutlets(db).flatMap((o) => (o.placeId ? [o.placeId] : []))),
        },
        { places: deps.places, save },
      )
      db.update(searches).set({ status: 'done', resultCount: count, error: null }).where(eq(searches.id, id)).run()
      return
    }

    const { count } = await sweepSearch(
      {
        keyword: search.keyword,
        keywords: search.keywords,
        excludeTypes: investor ? INVESTOR_EXCLUDED_TYPES : [],
        excludeNames: investor ? INVESTOR_EXCLUDED_NAMES : undefined,
        country: search.country,
        city,
        district: search.district,
        radiusM: search.radiusM,
        share: !investor,
        max: search.maxResults,
        cursor: search.cursor,
        existingIds,
      },
      {
        places: deps.places,
        cities,
        save,
        checkpoint: (cursor, resultCount) => {
          db.update(searches).set({ cursor, resultCount }).where(eq(searches.id, id)).run()
        },
      },
    )

    db.update(searches)
      .set({ status: 'done', resultCount: count, error: null })
      .where(eq(searches.id, id))
      .run()
  } catch (err) {
    console.error(`Search ${id} failed:`, err)
    // Store a user-facing message (JSON {title, detail}); the raw API error is only logged.
    db.update(searches)
      .set({ status: 'failed', error: JSON.stringify(describeSearchError(err)) })
      .where(eq(searches.id, id))
      .run()
  }
}

export function getSearchWithResults(
  db: Db,
  id: number,
): { search: Search; results: SearchResult[] } | null {
  const search = db.select().from(searches).where(eq(searches.id, id)).get()
  if (!search) return null
  const results = db
    .select()
    .from(searchResults)
    .where(eq(searchResults.searchId, id))
    .orderBy(asc(searchResults.id))
    .all()
  return { search, results }
}