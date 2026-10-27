import { describe, expect, it } from 'vitest'
import { saveLeads } from '@/lib/leads/repo'
import { inKecamatan, kecamatanFromAddress, loadKecamatan } from '@/lib/places/kecamatan'
import type { PlacesClient, TextSearchRequest } from '@/lib/places/types'
import { parseSearchInput } from '@/lib/searches/input'
import { createSearch, getSearchWithResults, runSearchJob } from '@/lib/searches/run'
import { leads } from '@/lib/db/schema'
import { testDb } from '../helpers/db'

const DEPOK = { name: 'Depok', lat: -6.4, lng: 106.8, population: 2_000_000 }

describe('kecamatan data', () => {
  it('lists the kecamatan of a city, also for Jakarta and English city names', () => {
    expect(loadKecamatan('ID', 'Depok')).toContain('Beji')
    expect(loadKecamatan('ID', 'Jakarta')).toEqual(expect.arrayContaining(['Cilandak', 'Kebayoran Baru', 'Tanah Abang']))
    expect(loadKecamatan('ID', 'South Tangerang')).toContain('Pondok Aren')
    expect(loadKecamatan('ID', 'Nowhere')).toEqual([])
    expect(loadKecamatan('AE', 'Dubai')).toEqual([])
  })

  it('reads the kecamatan from a Google address', () => {
    expect(kecamatanFromAddress('Jl. Margonda Raya, Kemiri Muka, Kec. Beji, Kota Depok, Jawa Barat')).toBe('Beji')
    expect(inKecamatan('Jl. X, Kec. Beji, Kota Depok', 'Beji')).toBe(true)
    expect(inKecamatan('Jl. X, Kec. Sukmajaya, Kota Depok', 'Beji')).toBe(false)
    expect(inKecamatan('Jl. Margonda No.1, Depok', 'Beji')).toBe(true) // no kecamatan named: kept
  })
})

describe('searching one kecamatan', () => {
  it('accepts only a kecamatan of the chosen city', () => {
    const cities = () => [DEPOK]
    const base = { kind: 'business', keyword: 'sekolah', country: 'ID', city: 'Depok', maxResults: 20 }
    expect(parseSearchInput({ ...base, district: 'Beji' }, cities)).toMatchObject({ ok: true, value: { district: 'Beji' } })
    expect(parseSearchInput({ ...base, district: 'Cilandak' }, cities)).toMatchObject({ ok: false })
    expect(parseSearchInput({ ...base, city: null, district: 'Beji' }, cities)).toMatchObject({ ok: false })
  })

  it('names the kecamatan in the query, drops places in another one and keeps it on the lead', async () => {
    const db = testDb()
    const id = createSearch(db, { keyword: 'sekolah', country: 'ID', city: 'Depok', district: 'Beji', radiusM: null, maxResults: 20 })
    const calls: TextSearchRequest[] = []
    const places: PlacesClient = {
      async textSearch(req) {
        calls.push(req)
        return {
          places: [
            { id: 'in', displayName: { text: 'SD Beji 1' }, formattedAddress: 'Jl. A, Kec. Beji, Kota Depok' },
            { id: 'other', displayName: { text: 'SD Sukmajaya' }, formattedAddress: 'Jl. B, Kec. Sukmajaya, Kota Depok' },
            { id: 'unnamed', displayName: { text: 'Majelis Taklim Al-Ikhlas' }, formattedAddress: 'Jl. C, Depok' },
          ],
        }
      },
    }
    await runSearchJob(db, id, { places, loadCities: () => [DEPOK] })
    expect(calls[0].textQuery).toBe('sekolah in Kecamatan Beji, Depok')
    const results = getSearchWithResults(db, id)!.results
    expect(results.map((r) => [r.placeId, r.district])).toEqual([
      ['in', 'Beji'],
      ['unnamed', 'Beji'],
    ])
    saveLeads(db, id, ['in'])
    expect(db.select().from(leads).get()!.district).toBe('Beji')
  })
})
