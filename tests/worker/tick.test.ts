import { describe, expect, it } from 'vitest'
import { createSearch, getSearchWithResults } from '@/lib/searches/run'
import { tick } from '@/worker/tick'
import { testDb } from '../helpers/db'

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

  it('does nothing when there is no work', async () => {
    const db = testDb()
    await expect(
      tick({ db, loadCities: () => [], places: { textSearch: async () => ({}) } }),
    ).resolves.toBeUndefined()
  })
})