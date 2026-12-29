import { describe, expect, it } from 'vitest'
import { normalizePlace, sweepSearch, type SweepInput } from '@/lib/places/sweep'
import type {
  City,
  NormalizedPlace,
  PlaceResult,
  TextSearchRequest,
  TextSearchResponse,
} from '@/lib/places/types'

const NY: City = { name: 'New York', lat: 40.7, lng: -74, population: 8_000_000 }
const LA: City = { name: 'Los Angeles', lat: 34, lng: -118, population: 4_000_000 }
const CHI: City = { name: 'Chicago', lat: 41.8, lng: -87.6, population: 500_000 }
const CITIES = [NY, LA, CHI]

const place = (id: string, extra: Partial<PlaceResult> = {}): PlaceResult => ({
  id,
  displayName: { text: `Biz ${id}` },
  businessStatus: 'OPERATIONAL',
  internationalPhoneNumber: '+1 650-253-0000',
  ...extra,
})

function setup(pages: Record<string, TextSearchResponse>) {
  const calls: TextSearchRequest[] = []
  const saved: NormalizedPlace[] = []
  const checkpoints: Array<[number, number]> = []
  const deps = {
    places: {
      async textSearch(req: TextSearchRequest) {
        calls.push(req)
        return pages[`${req.textQuery}|${req.pageToken ?? ''}`] ?? { places: [] }
      },
    },
    cities: CITIES,
    save: (p: NormalizedPlace[]) => saved.push(...p),
    checkpoint: (cursor: number, count: number) => checkpoints.push([cursor, count]),
  }
  return { calls, saved, checkpoints, deps }
}

const base: SweepInput = { keyword: 'charcoal', country: 'US', max: 100, cursor: 0, existingIds: new Set() }

describe('sweepSearch', () => {
  it('sweeps cities by population and stops at max', async () => {
    const t = setup({
      'charcoal in New York|': { places: [place('a'), place('b'), place('c')] },
      'charcoal in Los Angeles|': { places: [place('c'), place('d'), place('e')] },
    })
    const res = await sweepSearch({ ...base, max: 4 }, t.deps)
    expect(res.count).toBe(4)
    expect(t.saved.map((p) => p.placeId)).toEqual(['a', 'b', 'c', 'd'])
    expect(t.calls.map((c) => c.textQuery)).toEqual(['charcoal in New York', 'charcoal in Los Angeles'])
  })

  it('follows nextPageToken up to 3 pages per city', async () => {
    const t = setup({
      'charcoal in New York|': { places: [place('a')], nextPageToken: 't1' },
      'charcoal in New York|t1': { places: [place('b')], nextPageToken: 't2' },
      'charcoal in New York|t2': { places: [place('c')], nextPageToken: 't3' },
    })
    await sweepSearch(base, t.deps)
    const nyCalls = t.calls.filter((c) => c.textQuery === 'charcoal in New York')
    expect(nyCalls.map((c) => c.pageToken)).toEqual([undefined, 't1', 't2'])
    expect(t.calls).toHaveLength(5)
  })

  it('builds requests with auto radius, region and language', async () => {
    const t = setup({})
    await sweepSearch(base, t.deps)
    expect(t.calls[0]).toEqual({
      textQuery: 'charcoal in New York',
      regionCode: 'US',
      languageCode: 'id',
      pageSize: 20,
      locationBias: { circle: { center: { latitude: 40.7, longitude: -74 }, radius: 50_000 } },
    })
    expect(t.calls[2].locationBias?.circle.radius).toBe(25_000)
  })

  it('searches only the chosen city with a radius override', async () => {
    const t = setup({})
    await sweepSearch({ ...base, city: CHI, radiusM: 5_000 }, t.deps)
    expect(t.calls).toHaveLength(1)
    expect(t.calls[0].textQuery).toBe('charcoal in Chicago')
    expect(t.calls[0].locationBias?.circle.radius).toBe(5_000)
  })

  it('skips businesses that are not operational', async () => {
    const t = setup({
      'charcoal in New York|': {
        places: [place('a', { businessStatus: 'CLOSED_PERMANENTLY' }), place('b')],
      },
    })
    await sweepSearch(base, t.deps)
    expect(t.saved.map((p) => p.placeId)).toEqual(['b'])
  })

  it('resumes from cursor and skips existing ids', async () => {
    const t = setup({
      'charcoal in Los Angeles|': { places: [place('a'), place('x')] },
    })
    const res = await sweepSearch({ ...base, cursor: 1, existingIds: new Set(['a']) }, t.deps)
    expect(t.calls[0].textQuery).toBe('charcoal in Los Angeles')
    expect(t.saved.map((p) => p.placeId)).toEqual(['x'])
    expect(res.count).toBe(2)
  })

  it('checkpoints after each completed city', async () => {
    const t = setup({ 'charcoal in New York|': { places: [place('a')] } })
    await sweepSearch(base, t.deps)
    expect(t.checkpoints).toEqual([
      [1, 1],
      [2, 1],
      [3, 1],
    ])
  })

  it('does nothing when existing ids already reach max', async () => {
    const t = setup({})
    const res = await sweepSearch({ ...base, max: 1, existingIds: new Set(['a']) }, t.deps)
    expect(res.count).toBe(1)
    expect(t.calls).toHaveLength(0)
  })
})

describe('normalizePlace', () => {
  it('maps fields and takes city from locality', () => {
    const p = normalizePlace(
      place('a', {
        formattedAddress: '1 Main St',
        primaryTypeDisplayName: { text: 'Pemasok batu bara' },
        location: { latitude: 1, longitude: 2 },
        websiteUri: 'https://a.test',
        rating: 4.6,
        userRatingCount: 1234,
        editorialSummary: { text: 'Family-run charcoal supplier.' },
        addressComponents: [{ longText: 'Brooklyn', shortText: 'Brooklyn', types: ['locality', 'political'] }],
      }),
      NY,
    )
    expect(p).toEqual({
      placeId: 'a',
      name: 'Biz a',
      address: '1 Main St',
      category: 'Pemasok batu bara',
      city: 'Brooklyn',
      district: null,
      lat: 1,
      lng: 2,
      phoneRaw: '+1 650-253-0000',
      website: 'https://a.test',
      rating: 4.6,
      ratingCount: 1234,
      summary: 'Family-run charcoal supplier.',
    })
  })

  it('falls back to the sweep target city and national phone', () => {
    const p = normalizePlace(
      { id: 'b', nationalPhoneNumber: '(650) 253-0000' },
      NY,
    )
    expect(p.city).toBe('New York')
    expect(p.name).toBe('')
    expect(p.phoneRaw).toBe('(650) 253-0000')
  })

  it('tolerates address components without types (seen in real API responses)', () => {
    const p = normalizePlace(
      {
        id: 'c',
        addressComponents: [
          { longText: 'Sahara Building', shortText: 'Sahara Building' },
          { longText: 'Dubai', shortText: 'Dubai', types: ['locality', 'political'] },
        ],
      },
      NY,
    )
    expect(p.city).toBe('Dubai')
  })
})
describe('sweepSearch with several keywords', () => {
  it('runs every keyword per city, dedupes across them and resumes on the flat cursor', async () => {
    const t = setup({
      'venture capital in New York|': { places: [place('a'), place('b')] },
      'family office in New York|': { places: [place('b'), place('c')] },
      'venture capital in Los Angeles|': { places: [place('d')] },
    })
    const res = await sweepSearch({ ...base, keywords: ['venture capital', 'family office'] }, t.deps)
    expect(t.calls.slice(0, 3).map((c) => c.textQuery)).toEqual([
      'venture capital in New York',
      'family office in New York',
      'venture capital in Los Angeles',
    ])
    expect(t.saved.map((p) => p.placeId)).toEqual(['a', 'b', 'c', 'd'])
    expect(res.count).toBe(4)
    expect(t.checkpoints.slice(0, 2)).toEqual([
      [1, 2],
      [2, 3],
    ])

    const resumed = setup({ 'venture capital in Los Angeles|': { places: [place('d')] } })
    await sweepSearch({ ...base, keywords: ['venture capital', 'family office'], cursor: 2 }, resumed.deps)
    expect(resumed.calls[0].textQuery).toBe('venture capital in Los Angeles')
  })

  it('skips places whose type is excluded', async () => {
    const t = setup({
      'charcoal in New York|': {
        places: [
          place('bank', { primaryType: 'bank' }),
          place('atm', { types: ['atm', 'finance'] }),
          place('vc', { primaryType: 'finance', types: ['finance'] }),
        ],
      },
    })
    await sweepSearch({ ...base, excludeTypes: ['bank', 'atm'] }, t.deps)
    expect(t.saved.map((p) => p.placeId)).toEqual(['vc'])
  })
})

describe('sweepSearch with several terms in one city', () => {
  it('gives each term its share, and what one leaves over to the next', async () => {
    const many = (id: string, n: number) => ({ places: Array.from({ length: n }, (_, i) => place(`${id}${i}`)), nextPageToken: 'lagi' })
    const t = setup({ 'kantor in New York|': many('a', 20), 'gym in New York|': { places: [place('g')] }, 'klinik in New York|': many('k', 20) })
    await sweepSearch({ ...base, city: NY, keywords: ['kantor', 'gym', 'klinik'], share: true, max: 30 }, t.deps)
    const found = (id: string) => t.saved.filter((p) => p.placeId.startsWith(id)).length
    expect([found('a'), found('g'), found('k')]).toEqual([10, 1, 19])
    expect(t.calls).toHaveLength(3)
  })
})
