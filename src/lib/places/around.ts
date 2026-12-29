import { boxAround, distanceM, quarters, type Box, type Point } from './geo'
import { isExcluded, normalizePlace } from './sweep'
import type { NormalizedPlace, PlacesClient } from './types'

const PAGE_SIZE = 20
/** Google returns at most 60 places per question; a busy area is then asked again in quarters. */
const MAX_PAGES = 3
const MAX_SPLITS = 2

export type AroundInput = {
  center: Point
  radiusM: number
  /** Every term is searched; they take turns, so one busy term does not use up all the results. */
  keywords: string[]
  excludeTypes?: string[]
  excludeNames?: RegExp
  country: string
  max: number
  /** Places found before a restart. */
  existingIds: Set<string>
  /** Never a lead: the business's own outlets. */
  ownIds: Set<string>
}

/** Every request costs money at Google: enough to fill `max`, with some room for places that are dropped. */
export const requestBudget = (keywords: number, max: number) => keywords * MAX_PAGES + Math.ceil(max / PAGE_SIZE) * 2

/** Finds places within a radius of one point. Unlike a city search, nothing outside the circle is returned. */
export async function searchAround(
  input: AroundInput,
  { places, save }: { places: PlacesClient; save: (found: NormalizedPlace[]) => void },
): Promise<{ count: number }> {
  const { center, radiusM, max } = input
  const excluded = new Set(input.excludeTypes ?? [])
  const seen = new Set(input.existingIds)
  type Question = { query: string; box: Box; splits: number; page: number; pageToken?: string }
  const queue: Question[] = input.keywords.map((query) => ({ query, box: boxAround(center, radiusM), splits: 0, page: 1 }))
  let budget = requestBudget(input.keywords.length, max)

  while (queue.length > 0 && seen.size < max && budget-- > 0) {
    const q = queue.shift()!
    const res = await places.textSearch({
      textQuery: q.query,
      regionCode: input.country,
      languageCode: 'id',
      pageSize: PAGE_SIZE,
      ...(q.pageToken ? { pageToken: q.pageToken } : {}),
      locationRestriction: {
        rectangle: {
          low: { latitude: q.box.low.lat, longitude: q.box.low.lng },
          high: { latitude: q.box.high.lat, longitude: q.box.high.lng },
        },
      },
    })

    const fresh: NormalizedPlace[] = []
    for (const p of res.places ?? []) {
      if (seen.size >= max) break
      if (seen.has(p.id) || input.ownIds.has(p.id)) continue
      if (p.businessStatus && p.businessStatus !== 'OPERATIONAL') continue
      if (isExcluded(p, excluded, input.excludeNames)) continue
      // The box has corners outside the circle.
      if (!p.location || distanceM(center, { lat: p.location.latitude, lng: p.location.longitude }) > radiusM) continue
      seen.add(p.id)
      const place = normalizePlace(p, null)
      const regency = p.addressComponents?.find((c) => c.types?.includes('administrative_area_level_2'))
      fresh.push({ ...place, city: place.city ?? regency?.longText ?? null })
    }
    if (fresh.length > 0) save(fresh)

    if (res.nextPageToken && q.page < MAX_PAGES) queue.push({ ...q, page: q.page + 1, pageToken: res.nextPageToken })
    else if (q.page === MAX_PAGES && (res.places?.length ?? 0) >= PAGE_SIZE && q.splits < MAX_SPLITS) {
      for (const box of quarters(q.box)) queue.push({ query: q.query, box, splits: q.splits + 1, page: 1 })
    }
  }
  return { count: seen.size }
}
