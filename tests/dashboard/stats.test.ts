import { describe, expect, it } from 'vitest'
import { createCampaign } from '@/lib/campaigns/repo'
import { addMessage, flagNeedsHuman, getOrCreateConversation } from '@/lib/conversations/repo'
import { getDashboardData } from '@/lib/dashboard/stats'
import { createSearch } from '@/lib/searches/run'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-19T08:00:00Z')

describe('getDashboardData', () => {
  it('returns zeros on an empty database', () => {
    const data = getDashboardData(testDb())
    expect(data.totals).toEqual({ leads: 0, searches: 0, activeCampaigns: 0, messagesSent: 0 })
    expect(data.leadStatus.map((g) => [g.key, g.count])).toEqual([
      ['new', 0],
      ['contacted', 0],
      ['unreachable', 0],
      ['no_phone', 0],
    ])
    expect(data.recentSearches).toEqual([])
    expect(data.activeCampaigns).toEqual([])
    expect(data.latestReplies).toEqual([])
    expect(data.needsHumanCount).toBe(0)
  })

  it('summarises leads, searches, campaigns and replies', () => {
    const db = testDb()
    createSearch(db, { keyword: 'charcoal', country: 'AE', city: null, radiusM: null, maxResults: 20 })
    createSearch(db, { keyword: 'shisha', country: 'US', city: 'Chicago', radiusM: null, maxResults: 60 })

    const fresh = insertLead(db)
    insertLead(db, { waStatus: 'queued' })
    const contacted = insertLead(db, { name: 'Acme', waStatus: 'contacted' })
    insertLead(db, { waStatus: 'invalid' })
    insertLead(db, { waStatus: 'skipped_landline' })
    insertLead(db, { phoneE164: null, waStatus: 'no_phone' })

    createCampaign(db, { name: 'UAE', templateName: 't', templateLang: 'en_US', variables: [], leadIds: [fresh.id] }, NOW)

    const conv = getOrCreateConversation(db, contacted.id, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'template', body: 'Hello' }, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Price please?' }, new Date(NOW.getTime() + 60_000))
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'Sure' }, new Date(NOW.getTime() + 120_000))
    flagNeedsHuman(db, conv.id)

    const data = getDashboardData(db)
    expect(data.totals).toEqual({ leads: 6, searches: 2, activeCampaigns: 1, messagesSent: 2 })
    expect(Object.fromEntries(data.leadStatus.map((g) => [g.key, g.count]))).toEqual({
      new: 2,
      contacted: 1,
      unreachable: 2,
      no_phone: 1,
    })
    expect(data.recentSearches.map((s) => s.keyword)).toEqual(['shisha', 'charcoal'])
    expect(data.activeCampaigns).toMatchObject([{ name: 'UAE', pending: 1 }])
    expect(data.latestReplies).toMatchObject([{ conversationId: conv.id, leadName: 'Acme', body: 'Price please?' }])
    expect(data.needsHumanCount).toBe(1)
  })
})
