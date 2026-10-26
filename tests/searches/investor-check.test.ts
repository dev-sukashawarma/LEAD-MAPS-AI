import { describe, expect, it } from 'vitest'
import type { AiResponder, InvestorCandidate } from '@/lib/ai/responder'
import { leads, searchResults } from '@/lib/db/schema'
import type { EnrichDeps } from '@/lib/enrich/website'
import { processInvestorChecks } from '@/lib/searches/investor-check'
import { createSearch } from '@/lib/searches/run'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

// No network in tests: every website read fails, so the AI judges from the Google facts.
const offline: EnrichDeps = { fetch: async () => { throw new Error('offline') }, lookup: async () => ['93.184.216.34'] } as unknown as EnrichDeps

function fakeAi() {
  const seen: InvestorCandidate[][] = []
  const ai: AiResponder = {
    respond: async () => ({ reply: '', intent: 'question' }),
    checkInvestors: async (candidates) => {
      seen.push(candidates)
      return candidates.map((c) =>
        c.name.includes('Capital')
          ? { id: c.id, verdict: 'investor' as const, reason: 'Firma private equity' }
          : { id: c.id, verdict: 'not_investor' as const, reason: 'Konsultan F&B, bukan investor' },
      )
    },
  }
  return { ai, seen }
}

describe('processInvestorChecks', () => {
  it('judges investor search results, then investor leads saved earlier', async () => {
    const db = testDb()
    const id = createSearch(db, { kind: 'investor', keyword: 'Investor', keywords: ['private equity firm'], country: 'ID', city: null, radiusM: null, maxResults: 20 })
    db.insert(searchResults).values([
      { searchId: id, placeId: 'p1', name: 'Novae Capital Partners', category: 'Perusahaan investasi' },
      { searchId: id, placeId: 'p2', name: 'CH Food Beverages Consultant', category: 'Konsultan' },
    ]).run()
    insertLead(db, { name: 'Old Food Consultant', kind: 'investor' })
    insertLead(db, { name: 'Kafe Senja', kind: 'business' })
    const { ai, seen } = fakeAi()

    expect(await processInvestorChecks(db, ai, offline, 1_000_000)).toBe(2)
    expect(seen[0].map((c) => c.name)).toEqual(['Novae Capital Partners', 'CH Food Beverages Consultant'])
    expect(db.select().from(searchResults).all().map((r) => [r.investorCheck, r.investorReason])).toEqual([
      ['investor', 'Firma private equity'],
      ['not_investor', 'Konsultan F&B, bukan investor'],
    ])

    expect(await processInvestorChecks(db, ai, offline, 1_000_000)).toBe(1) // the saved investor lead
    const saved = db.select().from(leads).all()
    expect(saved.find((l) => l.name === 'Old Food Consultant')).toMatchObject({ investorCheck: 'not_investor' })
    expect(saved.find((l) => l.name === 'Kafe Senja')!.investorCheck).toBeNull() // businesses are not checked
    expect(await processInvestorChecks(db, ai, offline, 1_000_000)).toBe(0)
  })
})
