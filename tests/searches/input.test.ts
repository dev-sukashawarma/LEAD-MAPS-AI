import { describe, expect, it } from 'vitest'
import { parseSearchInput } from '@/lib/searches/input'
import type { City } from '@/lib/places/types'

const cities = (country: string): City[] =>
  country === 'US' ? [{ name: 'Chicago', lat: 41.8, lng: -87.6, population: 2_700_000 }] : []

describe('parseSearchInput', () => {
  it('accepts a country-wide search', () => {
    expect(parseSearchInput({ keyword: ' charcoal ', country: 'us', maxResults: 500 }, cities)).toEqual({
      ok: true,
      value: { keyword: 'charcoal', country: 'US', city: null, radiusM: null, maxResults: 500 },
    })
  })

  it('accepts a city with a manual radius in km', () => {
    const res = parseSearchInput(
      { keyword: 'charcoal', country: 'US', city: 'Chicago', radiusKm: 10, maxResults: 60 },
      cities,
    )
    expect(res).toEqual({
      ok: true,
      value: { keyword: 'charcoal', country: 'US', city: 'Chicago', radiusM: 10_000, maxResults: 60 },
    })
  })

  it('rejects unknown cities, radius without city and bad options', () => {
    expect(parseSearchInput({ keyword: 'k', country: 'US', city: 'Nowhere', maxResults: 20 }, cities).ok).toBe(false)
    expect(parseSearchInput({ keyword: 'k', country: 'US', radiusKm: 10, maxResults: 20 }, cities).ok).toBe(false)
    expect(parseSearchInput({ keyword: 'k', country: 'US', maxResults: 30 }, cities).ok).toBe(false)
    expect(parseSearchInput({ keyword: '', country: 'US', maxResults: 20 }, cities).ok).toBe(false)
    expect(parseSearchInput(null, cities).ok).toBe(false)
  })
})