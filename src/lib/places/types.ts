export type City = { name: string; lat: number; lng: number; population: number }

export type PlaceResult = {
  id: string
  displayName?: { text: string }
  formattedAddress?: string
  addressComponents?: { longText: string; shortText: string; types?: string[] }[]
  location?: { latitude: number; longitude: number }
  primaryTypeDisplayName?: { text: string }
  primaryType?: string
  types?: string[]
  nationalPhoneNumber?: string
  internationalPhoneNumber?: string
  websiteUri?: string
  rating?: number
  userRatingCount?: number
  editorialSummary?: { text: string }
  businessStatus?: string
}

export type TextSearchRequest = {
  textQuery: string
  regionCode: string
  languageCode: string
  pageSize: number
  pageToken?: string
  locationBias?: {
    circle: { center: { latitude: number; longitude: number }; radius: number }
  }
  /** Nothing outside it is returned; Google only takes a rectangle here. */
  locationRestriction?: {
    rectangle: { low: { latitude: number; longitude: number }; high: { latitude: number; longitude: number } }
  }
}

export type TextSearchResponse = { places?: PlaceResult[]; nextPageToken?: string }

export type PlaceDetails = Pick<PlaceResult, 'rating' | 'userRatingCount' | 'editorialSummary'>

export interface PlacesClient {
  textSearch(req: TextSearchRequest): Promise<TextSearchResponse>
  /** A few places matching a name or address, with where they are. */
  findPlaces?(query: string, country: string): Promise<PlaceResult[]>
  /** Rating and description of one place, for leads saved before searches returned them. */
  placeDetails?(placeId: string): Promise<PlaceDetails>
}

export type NormalizedPlace = {
  placeId: string
  name: string
  address: string | null
  category: string | null
  city: string | null
  district: string | null
  lat: number | null
  lng: number | null
  phoneRaw: string | null
  website: string | null
  rating: number | null
  ratingCount: number | null
  summary: string | null
}