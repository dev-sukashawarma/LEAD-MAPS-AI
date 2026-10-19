import { autoRadius } from './cities'
import type { City, NormalizedPlace, PlaceResult, PlacesClient } from './types'

const MAX_PAGES = 3

export type SweepInput = {
  keyword: string
  country: string
  city?: City
  radiusM?: number | null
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

export function normalizePlace(p: PlaceResult, target: City): NormalizedPlace {
  const locality = p.addressComponents?.find((c) => c.types?.includes('locality'))
  return {
    placeId: p.id,
    name: p.displayName?.text ?? '',
    address: p.formattedAddress ?? null,
    category: p.primaryTypeDisplayName?.text ?? null,
    city: locality?.longText ?? target.name,
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    phoneRaw: p.internationalPhoneNumber ?? p.nationalPhoneNumber ?? null,
    website: p.websiteUri ?? null,
  }
}

export async function sweepSearch(input: SweepInput, deps: SweepDeps): Promise<{ count: number }> {
  const targets = input.city ? [input.city] : deps.cities
  const seen = new Set(input.existingIds)
  if (seen.size >= input.max) return { count: seen.size }

  for (let i = input.cursor; i < targets.length; i++) {
    const target = targets[i]
    const radius = input.radiusM ?? autoRadius(target.population)
    let pageToken: string | undefined

    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await deps.places.textSearch({
        textQuery: `${input.keyword} in ${target.name}`,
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
        if (seen.size >= input.max) break
        if (seen.has(p.id)) continue
        if (p.businessStatus && p.businessStatus !== 'OPERATIONAL') continue
        seen.add(p.id)
        fresh.push(normalizePlace(p, target))
      }
      if (fresh.length > 0) deps.save(fresh)

      if (seen.size >= input.max) {
        deps.checkpoint(i, seen.size)
        return { count: seen.size }
      }
      if (!res.nextPageToken) break
      pageToken = res.nextPageToken
    }

    deps.checkpoint(i + 1, seen.size)
  }

  return { count: seen.size }
}