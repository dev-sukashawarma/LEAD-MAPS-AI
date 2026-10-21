import { describe, expect, it } from 'vitest'
import { leads, searchResults } from '@/lib/db/schema'
import { countLeadsByKind, listLeads, pageLeads, saveLeads } from '@/lib/leads/repo'
import { insertLead } from '../helpers/leads'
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

describe('pageLeads', () => {
  it('pages newest first, 15 per page, and clamps out-of-range pages', () => {
    const db = testDb()
    for (let i = 1; i <= 32; i++) insertLead(db, { name: `Lead nomor ${i}` })
    const first = pageLeads(db, {})
    expect(first).toMatchObject({ total: 32, page: 1, pages: 3, pageSize: 15 })
    expect(first.rows).toHaveLength(15)
    expect(first.rows[0].name).toBe('Lead nomor 32')
    const last = pageLeads(db, { page: 3 })
    expect(last.rows.map((l) => l.name)).toEqual(['Lead nomor 2', 'Lead nomor 1'])
    expect(pageLeads(db, { page: 99 }).page).toBe(3)
    expect(pageLeads(db, { page: 0 }).page).toBe(1)
  })

  it('searches name, category, city, phone, email and website, case-insensitively and literally', () => {
    const db = testDb()
    insertLead(db, { name: 'Kumo Shabu', category: 'Restoran Jepang', city: 'Jakarta' })
    insertLead(db, { name: 'Kopi Kenangan', category: 'Kedai Kopi', city: 'Bandung', email: 'halo@kopi.id' })
    insertLead(db, { name: 'Diskon 100%_promo', city: 'Surabaya', website: 'https://www.ismaya.com/brands/markette', kind: 'investor' })
    const names = (q: string, kind: 'all' | 'business' | 'investor' = 'all') => pageLeads(db, { q, kind }).rows.map((l) => l.name)

    expect(names('kumo')).toEqual(['Kumo Shabu'])
    expect(names('jepang')).toEqual(['Kumo Shabu'])
    expect(names('bandung')).toEqual(['Kopi Kenangan'])
    expect(names('halo@kopi')).toEqual(['Kopi Kenangan'])
    expect(names('ismaya')).toEqual(['Diskon 100%_promo'])
    expect(names('100%_')).toEqual(['Diskon 100%_promo'])
    expect(names('%')).toEqual(['Diskon 100%_promo'])
    expect(names('ismaya', 'business')).toEqual([])
    expect(pageLeads(db, { q: '  ' }).total).toBe(3)
    expect(listLeads(db, 'all', 'kopi').map((l) => l.name)).toEqual(['Kopi Kenangan'])
  })
})

describe('pageLeads searches every column', () => {
  it('matches Jenis, Rating, LinkedIn, Status WA and phones typed as 08', () => {
    const db = testDb()
    insertLead(db, { name: 'Kumo Shabu', rating: 4.6, ratingCount: 330, phoneE164: '+6281234567890', waStatus: 'new' })
    insertLead(db, { name: 'Markette', rating: 5, linkedin: 'https://www.linkedin.com/company/ismaya', waStatus: 'contacted' })
    insertLead(db, { name: 'Gulf VC', kind: 'investor', phoneE164: null, waStatus: 'no_phone' })
    insertLead(db, { name: 'Toko Berhenti', waStatus: 'contacted', status: 'opted_out' })
    const names = (q: string) => pageLeads(db, { q }).rows.map((l) => l.name).sort()

    expect(names('investor')).toEqual(['Gulf VC'])
    expect(names('4,6')).toEqual(['Kumo Shabu'])
    expect(names('4.6')).toEqual(['Kumo Shabu'])
    expect(names('5')).toContain('Markette')
    expect(names('linkedin.com/company/ismaya')).toEqual(['Markette'])
    expect(names('sudah dihubungi')).toEqual(['Markette'])
    expect(names('Tanpa nomor')).toEqual(['Gulf VC'])
    expect(names('minta berhenti')).toEqual(['Toko Berhenti'])
    expect(names('0812 3456')).toEqual(['Kumo Shabu'])
    expect(names('+62 812-3456')).toEqual(['Kumo Shabu'])
    expect(names('bisnis')).toEqual(['Kumo Shabu', 'Markette', 'Toko Berhenti'])
  })
})
