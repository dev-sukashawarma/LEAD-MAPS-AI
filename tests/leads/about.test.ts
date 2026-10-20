import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { AiResponder, LeadFacts } from '@/lib/ai/responder'
import { leads } from '@/lib/db/schema'
import { fallbackAbout, getLeadAbout, leadFacts } from '@/lib/leads/about'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

function fakeAi(result: string | Error) {
  const calls: LeadFacts[] = []
  const ai: AiResponder = {
    respond: async () => ({ reply: '', intent: 'question' }),
    describeLead: async (facts) => {
      calls.push(facts)
      if (result instanceof Error) throw result
      return result
    },
  }
  return { ai, calls }
}

describe('fallbackAbout', () => {
  it('builds a plain sentence from the facts it has', () => {
    expect(
      fallbackAbout({
        name: 'Kumo Shabu',
        kind: 'business',
        category: 'Restoran Jepang',
        city: 'Jakarta',
        country: 'ID',
        address: null,
        website: null,
        rating: 4.6,
        ratingCount: 1234,
        googleSummary: 'Shabu-shabu all you can eat.',
        siteDescription: null,
      }),
    ).toBe('Kumo Shabu adalah restoran jepang di Jakarta. Rating 4,6 dari 1.234 ulasan di Google. Shabu-shabu all you can eat.')
    expect(fallbackAbout({ name: 'X', kind: 'investor', category: null, city: null, country: 'AE', address: null, website: null, rating: null, ratingCount: null, googleSummary: null, siteDescription: null })).toBe(
      'X adalah investor di Uni Emirat Arab.',
    )
  })
})

describe('getLeadAbout', () => {
  it('asks the AI once and caches the answer', async () => {
    const db = testDb()
    const lead = insertLead(db, { name: 'Markette', category: 'Restoran Masakan Barat', city: 'Jakarta', rating: 4.5, ratingCount: 980, siteDescription: 'Casual dining by Ismaya Group.' })
    const first = fakeAi('Markette adalah restoran masakan barat di Grand Indonesia, Jakarta, bagian dari Ismaya Group.')
    expect(await getLeadAbout(db, lead.id, first.ai)).toEqual({
      about: 'Markette adalah restoran masakan barat di Grand Indonesia, Jakarta, bagian dari Ismaya Group.',
      source: 'ai',
    })
    expect(first.calls[0]).toMatchObject({ name: 'Markette', rating: 4.5, ratingCount: 980, siteDescription: 'Casual dining by Ismaya Group.' })

    const second = fakeAi('should not be used')
    expect((await getLeadAbout(db, lead.id, second.ai))?.source).toBe('cache')
    expect(second.calls).toHaveLength(0)
  })

  it('falls back without caching when the AI fails', async () => {
    const db = testDb()
    const lead = insertLead(db, { name: 'BanBan', category: 'Bar', city: 'Jakarta' })
    const res = await getLeadAbout(db, lead.id, fakeAi(new Error('timeout')).ai)
    expect(res).toEqual({ about: 'BanBan adalah bar di Jakarta.', source: 'fallback' })
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.about).toBeNull()
  })

  it('returns null for an unknown lead', async () => {
    expect(await getLeadAbout(testDb(), 999, fakeAi('x').ai)).toBeNull()
  })

  it('exposes the facts used', () => {
    const db = testDb()
    const lead = insertLead(db, { name: 'Gulf VC', kind: 'investor', summary: 'VC firm' })
    expect(leadFacts(lead)).toMatchObject({ name: 'Gulf VC', kind: 'investor', googleSummary: 'VC firm' })
  })
})
