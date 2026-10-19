import { describe, expect, it } from 'vitest'
import { searchResults } from '@/lib/db/schema'
import { listLeads, saveLeads } from '@/lib/leads/repo'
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