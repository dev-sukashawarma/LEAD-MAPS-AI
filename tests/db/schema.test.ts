import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { searchResults, searches } from '@/lib/db/schema'
import { testDb } from '../helpers/db'

describe('database', () => {
  it('migrates and stores a search with defaults', () => {
    const db = testDb()
    const row = db
      .insert(searches)
      .values({ keyword: 'charcoal', country: 'US', maxResults: 100 })
      .returning()
      .get()
    expect(row.status).toBe('queued')
    expect(row.cursor).toBe(0)
    expect(row.createdAt).toBeInstanceOf(Date)
  })

  it('rejects duplicate place per search', () => {
    const db = testDb()
    const s = db
      .insert(searches)
      .values({ keyword: 'k', country: 'US', maxResults: 20 })
      .returning()
      .get()
    db.insert(searchResults).values({ searchId: s.id, placeId: 'p1', name: 'A' }).run()
    expect(() =>
      db.insert(searchResults).values({ searchId: s.id, placeId: 'p1', name: 'A' }).run(),
    ).toThrow()
    const rows = db.select().from(searchResults).where(eq(searchResults.searchId, s.id)).all()
    expect(rows).toHaveLength(1)
  })
})