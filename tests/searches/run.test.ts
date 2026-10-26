import { describe, expect, it } from 'vitest'
import {
  claimNextSearch,
  createSearch,
  getSearchWithResults,
  runSearchJob,
} from '@/lib/searches/run'
import type { City, PlacesClient, TextSearchRequest } from '@/lib/places/types'
import { testDb } from '../helpers/db'

const CITIES: City[] = [
  { name: 'Dubai', lat: 25.2, lng: 55.3, population: 3_000_000 },
  { name: 'Abu Dhabi', lat: 24.4, lng: 54.4, population: 1_500_000 },
]
const loadCities = () => CITIES

function places(map: Record<string, string[]>): PlacesClient & { calls: TextSearchRequest[] } {
  const calls: TextSearchRequest[] = []
  return {
    calls,
    async textSearch(req) {
      calls.push(req)
      return {
        places: (map[req.textQuery] ?? []).map((id) => ({
          id,
          displayName: { text: `Biz ${id}` },
          internationalPhoneNumber: '+971 50 123 4567',
        })),
      }
    },
  }
}

const input = { keyword: 'charcoal', country: 'AE', city: null, radiusM: null, maxResults: 20 }

describe('search jobs', () => {
  it('claims queued searches oldest first and marks them running', () => {
    const db = testDb()
    const a = createSearch(db, input)
    const b = createSearch(db, input)
    expect(claimNextSearch(db)).toBe(a)
    expect(getSearchWithResults(db, a)?.search.status).toBe('running')
    // a is still running (e.g. worker crashed) so it is claimed again before b
    expect(claimNextSearch(db)).toBe(a)
    expect(b).toBeGreaterThan(a)
  })

  it('returns null when nothing is queued', () => {
    expect(claimNextSearch(testDb())).toBeNull()
  })

  it('runs a sweep, stores results and marks the search done', async () => {
    const db = testDb()
    const id = createSearch(db, input)
    const p = places({ 'charcoal in Dubai': ['a', 'b'], 'charcoal in Abu Dhabi': ['b', 'c'] })
    await runSearchJob(db, id, { places: p, loadCities })
    const res = getSearchWithResults(db, id)!
    expect(res.search.status).toBe('done')
    expect(res.search.resultCount).toBe(3)
    expect(res.search.cursor).toBe(2)
    expect(res.results.map((r) => r.placeId)).toEqual(['a', 'b', 'c'])
    expect(res.results[0]).toMatchObject({ name: 'Biz a', city: 'Dubai', phoneRaw: '+971 50 123 4567' })
  })

  it('searches only the chosen city', async () => {
    const db = testDb()
    const id = createSearch(db, { ...input, city: 'Abu Dhabi', radiusM: 5000 })
    const p = places({ 'charcoal in Abu Dhabi': ['c'] })
    await runSearchJob(db, id, { places: p, loadCities })
    expect(p.calls.map((c) => c.textQuery)).toEqual(['charcoal in Abu Dhabi'])
    expect(p.calls[0].locationBias?.circle.radius).toBe(5000)
  })

  it('marks the search failed with the error message', async () => {
    const db = testDb()
    const id = createSearch(db, input)
    const failing: PlacesClient = {
      async textSearch() {
        throw new Error('quota exceeded')
      },
    }
    await runSearchJob(db, id, { places: failing, loadCities })
    const s = getSearchWithResults(db, id)!.search
    expect(s.status).toBe('failed')
    expect(JSON.parse(s.error!)).toEqual({ title: 'Pencarian gagal', detail: 'quota exceeded' })
  })
})
describe('investor search jobs', () => {
  it('searches every investor query and drops banks', async () => {
    const db = testDb()
    const id = createSearch(db, {
      kind: 'investor',
      keyword: 'Investor: Venture Capital, Family Office',
      keywords: ['venture capital firm', 'family office'],
      country: 'AE',
      city: 'Dubai',
      radiusM: null,
      maxResults: 20,
    })
    const calls: string[] = []
    const places: PlacesClient = {
      async textSearch(req) {
        calls.push(req.textQuery)
        return req.textQuery.startsWith('venture')
          ? { places: [{ id: 'vc', displayName: { text: 'Gulf VC' }, primaryType: 'finance' }, { id: 'bank', displayName: { text: 'Big Bank' }, primaryType: 'bank' }] }
          : { places: [{ id: 'fo', displayName: { text: 'Al Family Office' } }] }
      },
    }
    await runSearchJob(db, id, { places, loadCities })
    expect(calls).toEqual(['venture capital firm in Dubai', 'family office in Dubai'])
    const res = getSearchWithResults(db, id)!
    expect(res.search).toMatchObject({ kind: 'investor', status: 'done', resultCount: 2 })
    expect(res.results.map((r) => r.placeId)).toEqual(['vc', 'fo'])
  })

  it('drops brokers, trading classes, consultants and venues by name or category', async () => {
    const db = testDb()
    const id = createSearch(db, { kind: 'investor', keyword: 'Investor: F&B', keywords: ['franchise investment company'], country: 'ID', city: null, radiusM: null, maxResults: 20 })
    const found = [
      { id: 'futures', displayName: { text: 'PT Equityworld Futures Medan' } },
      { id: 'class', displayName: { text: 'Belajar Saham Medan' } },
      { id: 'consult', displayName: { text: 'CH Food Beverages' }, primaryTypeDisplayName: { text: 'Konsultan' } },
      { id: 'venue', displayName: { text: 'Summarecon Mutiara Makassar Convention Center' } },
      { id: 'pe', displayName: { text: 'Novae Capital Partners' } },
    ]
    const places: PlacesClient = { textSearch: async () => ({ places: found }) }
    await runSearchJob(db, id, { places, loadCities: () => [{ name: 'Jakarta', lat: -6.2, lng: 106.8, population: 10_000_000 }] })
    expect(getSearchWithResults(db, id)!.results.map((r) => r.placeId)).toEqual(['pe'])
  })
})
