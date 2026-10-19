import { describe, expect, it } from 'vitest'
import { createCampaign } from '@/lib/campaigns/repo'
import { outbox } from '@/lib/db/schema'
import { createSearch, getSearchWithResults } from '@/lib/searches/run'
import { tick } from '@/worker/tick'
import { testDb } from '../helpers/db'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-19T06:00:00Z')

describe('worker tick', () => {
  it('processes the next queued search', async () => {
    const db = testDb()
    const id = createSearch(db, {
      keyword: 'charcoal',
      country: 'AE',
      city: null,
      radiusM: null,
      maxResults: 20,
    })
    await tick({
      db,
      loadCities: () => [{ name: 'Dubai', lat: 25.2, lng: 55.3, population: 3_000_000 }],
      places: {
        async textSearch() {
          return { places: [{ id: 'a', displayName: { text: 'A' } }] }
        },
      },
    })
    const res = getSearchWithResults(db, id)!
    expect(res.search.status).toBe('done')
    expect(res.results).toHaveLength(1)
  })

  it('processes outreach outbox when wa client is provided', async () => {
    const db = testDb()
    const lead = insertLead(db, { timezone: 'Asia/Dubai' })
    createCampaign(db, {
      name: 'UAE test',
      templateName: 'intro',
      templateLang: 'en_US',
      variables: [],
      leadIds: [lead.id],
    }, NOW)

    const wa = fakeWa()
    await tick({
      db,
      loadCities: () => [],
      places: { textSearch: async () => ({}) },
      wa: wa.client,
      now: () => NOW,
    })

    expect(wa.calls).toHaveLength(1)
    expect(db.select().from(outbox).all()[0].status).toBe('sent')
  })

  it('does nothing when there is no work', async () => {
    const db = testDb()
    await expect(
      tick({ db, loadCities: () => [], places: { textSearch: async () => ({}) } }),
    ).resolves.toBeUndefined()
  })
})