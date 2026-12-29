import { autoRadius } from './cities'
import { inKecamatan, kecamatanFromAddress } from './kecamatan'
import type { City, NormalizedPlace, PlaceResult, PlacesClient } from './types'

const MAX_PAGES = 3

export type SweepInput = {
  keyword: string
  /** Several query terms searched per city (e.g. investor types); defaults to [keyword]. */
  keywords?: string[] | null
  /** Google place types to drop, matched against primaryType and types. */
  excludeTypes?: string[]
  /** Places whose name or Google category matches are skipped too. */
  excludeNames?: RegExp
  country: string
  city?: City
  /** One kecamatan of `city`: searched by name, and places named in another kecamatan are dropped. */
  district?: string | null
  radiusM?: number | null
  /** Several terms in one city each get their share of `max`; what one leaves over goes to the next. */
  share?: boolean
  max: number
  cursor: number
  existingIds: Set<string>
}

export type SweepDeps = {
  places: PlacesClient
  cities: City[]
  save: (places: NormalizedPlace[]) => void
  checkpoint: (cursor: number, count: number) => void
}

export function normalizePlace(p: PlaceResult, target: City | null, district: string | null = null): NormalizedPlace {
  const locality = p.addressComponents?.find((c) => c.types?.includes('locality'))
  return {
    placeId: p.id,
    name: p.displayName?.text ?? '',
    address: p.formattedAddress ?? null,
    category: p.primaryTypeDisplayName?.text ?? null,
    city: locality?.longText ?? target?.name ?? null,
    district: district ?? kecamatanFromAddress(p.formattedAddress ?? null),
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    phoneRaw: p.internationalPhoneNumber ?? p.nationalPhoneNumber ?? null,
    website: p.websiteUri ?? null,
    rating: p.rating ?? null,
    ratingCount: p.userRatingCount ?? null,
    summary: p.editorialSummary?.text ?? null,
  }
}

export function isExcluded(p: PlaceResult, excluded: Set<string>, names?: RegExp): boolean {
  if (names && [p.displayName?.text, p.primaryTypeDisplayName?.text].some((text) => text && names.test(text))) return true
  if (excluded.size === 0) return false
  return (p.primaryType !== undefined && excluded.has(p.primaryType)) || (p.types ?? []).some((t) => excluded.has(t))
}

export async function sweepSearch(input: SweepInput, deps: SweepDeps): Promise<{ count: number }> {
  const cities = input.city ? [input.city] : deps.cities
  const queries = input.keywords?.length ? input.keywords : [input.keyword]
  // City-major order spreads results across cities; the cursor indexes this flat list.
  const targets = cities.flatMap((city) => queries.map((query) => ({ city, query })))
  const excluded = new Set(input.excludeTypes ?? [])
  const seen = new Set(input.existingIds)
  if (seen.size >= input.max) return { count: seen.size }

  for (let i = input.cursor; i < targets.length; i++) {
    const { city: target, query } = targets[i]
    const radius = input.radiusM ?? autoRadius(target.population)
    let pageToken: string | undefined
    const limit = input.share && input.city ? seen.size + Math.ceil((input.max - seen.size) / (targets.length - i)) : input.max

    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await deps.places.textSearch({
        textQuery: input.district ? `${query} in Kecamatan ${input.district}, ${target.name}` : `${query} in ${target.name}`,
        regionCode: input.country,
        languageCode: 'id',
        pageSize: 20,
        ...(pageToken ? { pageToken } : {}),
        locationBias: {
          circle: { center: { latitude: target.lat, longitude: target.lng }, radius },
        },
      })

      const fresh: NormalizedPlace[] = []
      for (const p of res.places ?? []) {
        if (seen.size >= limit) break
        if (seen.has(p.id)) continue
        if (p.businessStatus && p.businessStatus !== 'OPERATIONAL') continue
        if (isExcluded(p, excluded, input.excludeNames)) continue
        if (input.district && !inKecamatan(p.formattedAddress ?? null, input.district)) continue
        seen.add(p.id)
        fresh.push(normalizePlace(p, target, input.district ?? null))
      }
      if (fresh.length > 0) deps.save(fresh)

      if (seen.size >= input.max) {
        deps.checkpoint(i, seen.size)
        return { count: seen.size }
      }
      if (!res.nextPageToken || seen.size >= limit) break
      pageToken = res.nextPageToken
    }

    deps.checkpoint(i + 1, seen.size)
  }

  return { count: seen.size }
}