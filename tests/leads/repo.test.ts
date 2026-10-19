import { describe, expect, it } from 'vitest'
import { leads, searchResults } from '@/lib/db/schema'
import { countLeadsByKind, listLeads, saveLeads } from '@/lib/leads/repo'
import { createSearch } from '@/lib/searches/run'
import { testDb } from '../helpers/db'

function seed() {
  const db = testDb()
  const searchId = createSearch(db, {
    keyword: 'charcoal',
    country: 'US',
    city: null,
    radiusM: null,
    maxResults: 20,
  })
  db.insert(searchResults)
    .values([
      { searchId, placeId: 'mobile', name: 'Mobile Co', city: 'Mountain View', lat: 37.42, lng: -122.08, phoneRaw: '+1 650-253-0000' },
      { searchId, placeId: 'nophone', name: 'No Phone Co', lat: 40.7, lng: -74, phoneRaw: null },
      { searchId, placeId: 'landline', name: 'Dubai Landline', lat: 25.2, lng: 55.3, phoneRaw: '+971 4 234 5678' },
      { searchId, placeId: 'unselected', name: 'Skip Me', phoneRaw: '+1 650-253-0000' },
    ])
    .run()
  return { db, searchId }
}

describe('saveLeads', () => {
  it('saves only selected results with normalized phone, status and timezone', () => {
    const { db, searchId } = seed()
    expect(saveLeads(db, searchId, ['mobile', 'nophone', 'landline'])).toEqual({ saved: 3 })
    const rows = listLeads(db)
    const byPlace = Object.fromEntries(rows.map((r) => [r.placeId, r]))
    expect(Object.keys(byPlace).sort()).toEqual(['landline', 'mobile', 'nophone'])
    expect(byPlace.mobile).toMatchObject({
      name: 'Mobile Co',
      country: 'US',
      phoneE164: '+16502530000',
      phoneType: 'fixed_line_or_mobile',
      waStatus: 'new',
      timezone: 'America/Los_Angeles',
      sourceSearchId: searchId,
    })
    expect(byPlace.nophone).toMatchObject({ phoneE164: null, waStatus: 'no_phone' })
    expect(byPlace.landline).toMatchObject({ phoneType: 'fixed_line', waStatus: 'skipped_landline' })
  })

  it('does not duplicate leads saved twice', () => {
    const { db, searchId } = seed()
    saveLeads(db, searchId, ['mobile'])
    expect(saveLeads(db, searchId, ['mobile'])).toEqual({ saved: 0 })
    expect(listLeads(db)).toHaveLength(1)
  })

  it('returns zero for an unknown search', () => {
    const { db } = seed()
    expect(saveLeads(db, 999, ['mobile'])).toEqual({ saved: 0 })
  })
})
describe('saveLeads kind and enrichment', () => {
  it('copies the search kind and queues leads with a website for email lookup', () => {
    const db = testDb()
    const searchId = createSearch(db, {
      kind: 'investor',
      keyword: 'Investor: Venture Capital',
      keywords: ['venture capital firm'],
      country: 'AE',
      city: null,
      radiusM: null,
      maxResults: 20,
    })
    db.insert(searchResults)
      .values([
        { searchId, placeId: 'site', name: 'Gulf VC', website: 'https://gulfvc.example' },
        { searchId, placeId: 'nosite', name: 'Quiet Capital' },
      ])
      .run()
    saveLeads(db, searchId, ['site', 'nosite'])
    const byPlace = Object.fromEntries(listLeads(db).map((l) => [l.placeId, l]))
    expect(byPlace.site).toMatchObject({ kind: 'investor', enrichStatus: 'pending' })
    expect(byPlace.nosite).toMatchObject({ kind: 'investor', enrichStatus: 'none' })
  })
})

describe('listLeads by kind', () => {
  it('filters and counts business vs investor leads', () => {
    const db = testDb()
    db.insert(leads).values([
      { placeId: 'b1', name: 'Shop', country: 'AE' },
      { placeId: 'i1', name: 'VC', country: 'AE', kind: 'investor' },
      { placeId: 'i2', name: 'PE', country: 'AE', kind: 'investor' },
    ]).run()
    expect(listLeads(db, 'investor').map((l) => l.placeId)).toEqual(['i2', 'i1'])
    expect(listLeads(db).length).toBe(3)
    expect(countLeadsByKind(db)).toEqual({ all: 3, business: 1, investor: 2 })
  })
})
