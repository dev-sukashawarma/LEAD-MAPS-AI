import { describe, expect, it } from 'vitest'
import { requestBudget, searchAround, type AroundInput } from '@/lib/places/around'
import { boxAround, distanceM, parsePoint, quarters } from '@/lib/places/geo'
import type { NormalizedPlace, PlaceResult, TextSearchRequest, TextSearchResponse } from '@/lib/places/types'

const OUTLET = { lat: -6.2, lng: 106.8 }
/** Metres north and east of the outlet. */
const near = (id: string, north: number, east = 0, extra: Partial<PlaceResult> = {}): PlaceResult => ({
  id,
  displayName: { text: id },
  location: { latitude: OUTLET.lat + north / 111_195, longitude: OUTLET.lng + east / (111_195 * Math.cos((OUTLET.lat * Math.PI) / 180)) },
  ...extra,
})

function setup(answer: (req: TextSearchRequest, n: number) => TextSearchResponse) {
  const calls: TextSearchRequest[] = []
  const saved: NormalizedPlace[] = []
  return {
    calls,
    saved,
    run: (over: Partial<AroundInput> = {}) =>
      searchAround(
        { center: OUTLET, radiusM: 2000, keywords: ['kantor'], country: 'ID', max: 100, existingIds: new Set(), ownIds: new Set(), ...over },
        { places: { textSearch: async (req) => (calls.push(req), answer(req, calls.length)) }, save: (p) => saved.push(...p) },
      ),
  }
}
const ids = (t: { saved: NormalizedPlace[] }) => t.saved.map((p) => p.placeId)

describe('geo', () => {
  it('measures distances and boxes', () => {
    // Monas to Bundaran HI, about 2.2 km.
    expect(distanceM({ lat: -6.1754, lng: 106.8272 }, { lat: -6.195, lng: 106.823 })).toBeGreaterThan(2150)
    expect(distanceM({ lat: -6.1754, lng: 106.8272 }, { lat: -6.195, lng: 106.823 })).toBeLessThan(2300)
    const box = boxAround(OUTLET, 3000)
    expect(distanceM(OUTLET, { lat: box.high.lat, lng: OUTLET.lng })).toBeCloseTo(3000, 0)
    expect(distanceM(OUTLET, { lat: OUTLET.lat, lng: box.high.lng })).toBeCloseTo(3000, 0)
    const parts = quarters(box)
    expect(parts).toHaveLength(4)
    expect(parts[0].high).toEqual(parts[3].low)
    expect([parts[0].low, parts[3].high]).toEqual([box.low, box.high])
  })

  it('reads coordinates and full Google Maps links only', () => {
    expect(parsePoint(' -6.2088, 106.8456 ')).toEqual({ lat: -6.2088, lng: 106.8456 })
    expect(parsePoint('https://www.google.com/maps/place/Suka/@-6.1,106.1,17z/data=!3m1!4b1!3d-6.25!4d106.75')).toEqual({ lat: -6.25, lng: 106.75 })
    expect(parsePoint('https://www.google.com/maps/@-6.1,106.1,17z')).toEqual({ lat: -6.1, lng: 106.1 })
    for (const text of ['Suka Shawarma Tebet', 'Jl. Raya No. 6.2, RT 10', '-96.5, 106.8', 'https://maps.app.goo.gl/abc']) expect(parsePoint(text)).toBeNull()
  })
})

describe('searchAround', () => {
  it('keeps only places inside the circle, never its own outlets or closed ones', async () => {
    const t = setup(() => ({
      places: [
        near('dekat', 500),
        near('tepat', 1990),
        near('luar', 2010),
        near('pojok', 1900, 1900), // inside the box, outside the circle
        near('outlet-sendiri', 0),
        near('tutup', 100, 0, { businessStatus: 'CLOSED_PERMANENTLY' }),
        { id: 'tanpa-lokasi' },
      ],
    }))
    expect((await t.run({ ownIds: new Set(['outlet-sendiri']) })).count).toBe(2)
    expect(ids(t)).toEqual(['dekat', 'tepat'])
    expect(t.calls[0]).toMatchObject({ textQuery: 'kantor', locationRestriction: { rectangle: { low: {}, high: {} } } })
    expect(t.calls[0]).not.toHaveProperty('locationBias')
  })

  it('names the city from the regency when Google gives no locality', async () => {
    const t = setup(() => ({ places: [near('a', 1, 0, { addressComponents: [{ longText: 'Kota Jakarta Selatan', shortText: 'x', types: ['administrative_area_level_2'] }] }), near('b', 2)] }))
    await t.run()
    expect(t.saved.map((p) => p.city)).toEqual(['Kota Jakarta Selatan', null])
  })

  it('lets several terms take turns, so one busy term does not use up the results', async () => {
    const t = setup((req, n) => ({ places: Array.from({ length: 20 }, (_, i) => near(`${req.textQuery}-${n}-${i}`, i)), nextPageToken: `t${n}` }))
    await t.run({ keywords: ['kantor', 'sekolah', 'gym'], max: 60 })
    expect(t.calls.map((c) => c.textQuery)).toEqual(['kantor', 'sekolah', 'gym'])
    expect(t.saved).toHaveLength(60)
  })

  it('asks a busy area again in quarters, with the token of the same question', async () => {
    const t = setup((req, n) => ({ places: Array.from({ length: 20 }, (_, i) => near(`${n}-${i}`, i)), ...(req.pageToken === 't2' ? {} : { nextPageToken: `t${n}` }) }))
    await t.run({ max: 100 })
    expect(t.calls.map((c) => c.pageToken)).toEqual([undefined, 't1', 't2', undefined, undefined])
    const width = (c: TextSearchRequest) => c.locationRestriction!.rectangle.high.longitude - c.locationRestriction!.rectangle.low.longitude
    expect(width(t.calls[3])).toBeCloseTo(width(t.calls[0]) / 2, 6)
  })

  it('stops at its request budget however much Google keeps offering', async () => {
    const t = setup((_req, n) => ({ places: Array.from({ length: 20 }, (_, i) => near(`jauh-${n}-${i}`, 9000)), nextPageToken: 't' }))
    expect((await t.run({ max: 100 })).count).toBe(0)
    expect(t.calls.length).toBeLessThanOrEqual(requestBudget(1, 100))
    expect(requestBudget(1, 100)).toBe(13)
  })

  it('goes on after a restart without counting a place twice', async () => {
    const t = setup(() => ({ places: [near('a', 1), near('b', 2)] }))
    expect((await t.run({ existingIds: new Set(['a']) })).count).toBe(2)
    expect(ids(t)).toEqual(['b'])
  })
})
