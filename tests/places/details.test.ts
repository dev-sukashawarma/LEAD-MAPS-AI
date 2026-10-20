import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { leads } from '@/lib/db/schema'
import { processLeadDetails } from '@/lib/places/details'
import type { PlacesClient } from '@/lib/places/types'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

describe('processLeadDetails', () => {
  it('stores rating and summary for pending leads, clears the old note and marks failures', async () => {
    const db = testDb()
    const ok = insertLead(db, { placeId: 'kumo', detailsStatus: 'pending', about: 'old note' })
    const broken = insertLead(db, { placeId: 'gone', detailsStatus: 'pending' })
    const done = insertLead(db, { placeId: 'fresh', rating: 4.1, ratingCount: 10 })
    const asked: string[] = []
    const places: PlacesClient = {
      textSearch: async () => ({}),
      placeDetails: async (id) => {
        asked.push(id)
        if (id === 'gone') throw new Error('404')
        return { rating: 4.6, userRatingCount: 1234, editorialSummary: { text: 'Shabu-shabu all you can eat' } }
      },
    }

    expect(await processLeadDetails(db, places)).toBe(2)
    const get = (id: number) => db.select().from(leads).where(eq(leads.id, id)).get()!
    expect(get(ok.id)).toMatchObject({ rating: 4.6, ratingCount: 1234, summary: 'Shabu-shabu all you can eat', detailsStatus: 'done', about: null })
    expect(get(broken.id).detailsStatus).toBe('failed')
    expect(get(done.id)).toMatchObject({ rating: 4.1, detailsStatus: 'done' })
    expect(asked.sort()).toEqual(['gone', 'kumo'])
    expect(await processLeadDetails(db, places)).toBe(0)
  })

  it('does nothing when the client cannot look up details', async () => {
    const db = testDb()
    insertLead(db, { detailsStatus: 'pending' })
    expect(await processLeadDetails(db, { textSearch: async () => ({}) })).toBe(0)
  })
})
