import type { PlaceDetails, PlaceResult, PlacesClient, TextSearchRequest, TextSearchResponse } from './types'

const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText'
const DETAILS_ENDPOINT = 'https://places.googleapis.com/v1/places'
const DETAILS_FIELD_MASK = 'rating,userRatingCount,editorialSummary'

export const PLACES_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.addressComponents',
  'places.location',
  'places.primaryTypeDisplayName',
  'places.primaryType',
  'places.types',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.rating',
  'places.userRatingCount',
  'places.editorialSummary',
  'places.businessStatus',
  'nextPageToken',
].join(',')

/** Only what tells outlets apart, so Google charges its lower rate. */
const FIND_FIELD_MASK = 'places.id,places.displayName,places.formattedAddress,places.addressComponents,places.location'

export class PlacesApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(`Places API ${status}: ${message}`)
    this.name = 'PlacesApiError'
  }
}

type Options = {
  apiKey: string
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  retryDelaysMs?: number[]
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export function createPlacesClient({
  apiKey,
  fetch: fetchImpl = globalThis.fetch,
  sleep = defaultSleep,
  retryDelaysMs = [1000, 4000],
}: Options): PlacesClient {
  return {
    async textSearch(req: TextSearchRequest): Promise<TextSearchResponse> {
      for (let attempt = 0; ; attempt++) {
        const res = await fetchImpl(ENDPOINT, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': PLACES_FIELD_MASK,
          },
          body: JSON.stringify(req),
        })
        if (res.ok) return (await res.json()) as TextSearchResponse
        const retryable = res.status === 429 || res.status >= 500
        if (!retryable || attempt >= retryDelaysMs.length) {
          throw new PlacesApiError(res.status, await res.text())
        }
        await sleep(retryDelaysMs[attempt])
      }
    },

    async findPlaces(query: string, country: string): Promise<PlaceResult[]> {
      const res = await fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': FIND_FIELD_MASK },
        body: JSON.stringify({ textQuery: query, regionCode: country, languageCode: 'id', pageSize: 10 }),
      })
      if (!res.ok) throw new PlacesApiError(res.status, await res.text())
      return ((await res.json()) as TextSearchResponse).places ?? []
    },

    async placeDetails(placeId: string): Promise<PlaceDetails> {
      const res = await fetchImpl(`${DETAILS_ENDPOINT}/${encodeURIComponent(placeId)}?languageCode=id`, {
        headers: { 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': DETAILS_FIELD_MASK },
      })
      if (!res.ok) throw new PlacesApiError(res.status, await res.text())
      return (await res.json()) as PlaceDetails
    },
  }
}