import { describe, expect, it } from 'vitest'
import { parseSearchInput } from '@/lib/searches/input'
import type { City } from '@/lib/places/types'

const cities = (country: string): City[] =>
  country === 'US' ? [{ name: 'Chicago', lat: 41.8, lng: -87.6, population: 2_700_000 }] : []

describe('parseSearchInput', () => {
  it('accepts a country-wide search', () => {
    expect(parseSearchInput({ keyword: ' charcoal ', country: 'us', maxResults: 500 }, cities)).toEqual({
      ok: true,
      value: { kind: 'business', keyword: 'charcoal', keywords: null, country: 'US', city: null, district: null, radiusM: null, maxResults: 500 },
    })
  })

  it('accepts a city with a manual radius in km', () => {
    const res = parseSearchInput(
      { keyword: 'charcoal', country: 'US', city: 'Chicago', radiusKm: 10, maxResults: 60 },
      cities,
    )
    expect(res).toEqual({
      ok: true,
      value: { kind: 'business', keyword: 'charcoal', keywords: null, country: 'US', city: 'Chicago', district: null, radiusM: 10_000, maxResults: 60 },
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
describe('parseSearchInput investor mode', () => {
  it('turns chosen investor types into several query terms', () => {
    expect(
      parseSearchInput({ kind: 'investor', investorTypes: ['venture_capital', 'family_office'], country: 'US', maxResults: 100 }, cities),
    ).toEqual({
      ok: true,
      value: {
        kind: 'investor',
        keyword: 'Investor: Venture Capital, Family Office',
        keywords: ['venture capital firm', 'family office'],
        country: 'US',
        city: null,
        district: null,
        radiusM: null,
        maxResults: 100,
      },
    })
  })

  it('requires at least one known investor type', () => {
    expect(parseSearchInput({ kind: 'investor', investorTypes: [], country: 'US', maxResults: 20 }, cities)).toEqual({
      ok: false,
      error: 'Pilih minimal satu jenis investor',
    })
    expect(parseSearchInput({ kind: 'investor', investorTypes: ['hedge'], country: 'US', maxResults: 20 }, cities).ok).toBe(false)
  })
})

describe('parseSearchInput custom investor types', () => {
  it('adds typed investor types as extra query terms', () => {
    expect(
      parseSearchInput(
        { kind: 'investor', investorTypes: ['angel'], customTypes: ['  investor properti ', 'Investor Properti', 'modal ventura syariah'], country: 'ID', maxResults: 20 },
        cities,
      ),
    ).toEqual({
      ok: true,
      value: {
        kind: 'investor',
        keyword: 'Investor: Angel Investor, investor properti, modal ventura syariah',
        keywords: ['angel investor network', 'investor properti', 'modal ventura syariah'],
        country: 'ID',
        city: null,
        district: null,
        radiusM: null,
        maxResults: 20,
      },
    })
  })

  it('accepts only custom types, but not nothing at all', () => {
    const onlyCustom = parseSearchInput({ kind: 'investor', customTypes: ['angel syndicate'], country: 'ID', maxResults: 20 }, cities)
    expect(onlyCustom.ok && onlyCustom.value.keywords).toEqual(['angel syndicate'])
    expect(parseSearchInput({ kind: 'investor', investorTypes: [], customTypes: ['   '], country: 'ID', maxResults: 20 }, cities)).toEqual({
      ok: false,
      error: 'Pilih minimal satu jenis investor',
    })
    expect(parseSearchInput({ kind: 'investor', customTypes: ['x'.repeat(61)], country: 'ID', maxResults: 20 }, cities).ok).toBe(false)
  })
})

describe('F&B investor sector', () => {
  it('searches F&B investor presets with their queries', () => {
    const res = parseSearchInput({ kind: 'investor', investorTypes: ['fnb_vc', 'franchise'], country: 'ID', city: null, maxResults: 20 }, cities)
    expect(res.ok && res.value).toMatchObject({
      keyword: 'Investor: VC F&B, Investor Waralaba',
      keywords: ['food and beverage venture capital', 'franchise investment company'],
    })
  })

  it('every sector has defaults from its own presets and excludes F&B outlets', async () => {
    const { DEFAULT_INVESTOR_TYPES, INVESTOR_TYPES, INVESTOR_EXCLUDED_TYPES } = await import('@/lib/searches/investor')
    for (const [sector, ids] of Object.entries(DEFAULT_INVESTOR_TYPES)) {
      for (const id of ids) expect(INVESTOR_TYPES.find((t) => t.id === id)?.sector).toBe(sector)
    }
    expect(INVESTOR_EXCLUDED_TYPES).toEqual(expect.arrayContaining(['restaurant', 'cafe', 'bakery', 'bar']))
  })
})
