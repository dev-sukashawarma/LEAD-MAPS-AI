import { describe, expect, it } from 'vitest'
import { addMessage, flagNeedsHuman, getOrCreateConversation } from '@/lib/conversations/repo'
import { conversations } from '@/lib/db/schema'
import { dailyActivity, getDashboardData } from '@/lib/dashboard/stats'
import { createSearch } from '@/lib/searches/run'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-19T08:00:00Z')

describe('getDashboardData', () => {
  it('returns zeros on an empty database', () => {
    const data = getDashboardData(testDb(), NOW)
    expect(data.totals).toEqual({ leads: 0, searches: 0, messagesSent: 0, repliesReceived: 0, chats: 0, waiting: 0 })
    expect(data.leadStatus.map((g) => [g.key, g.count])).toEqual([
      ['new', 0],
      ['contacted', 0],
      ['unreachable', 0],
      ['no_phone', 0],
    ])
    expect(data.daily).toHaveLength(14)
    expect(data.recentSearches).toEqual([])
    expect(data.waitingChats).toEqual([])
    expect(data.latestReplies).toEqual([])
  })

  it('summarises leads, searches, chats and replies', () => {
    const db = testDb()
    createSearch(db, { keyword: 'charcoal', country: 'AE', city: null, radiusM: null, maxResults: 20 })
    createSearch(db, { keyword: 'shisha', country: 'US', city: 'Chicago', radiusM: null, maxResults: 60 })

    insertLead(db)
    insertLead(db, { waStatus: 'queued' })
    const contacted = insertLead(db, { name: 'Acme', waStatus: 'contacted' })
    insertLead(db, { waStatus: 'invalid' })
    insertLead(db, { waStatus: 'skipped_landline' })
    insertLead(db, { phoneE164: null, waStatus: 'no_phone' })

    const conv = getOrCreateConversation(db, contacted.id, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'Hello' }, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Price please?' }, new Date(NOW.getTime() + 60_000))
    db.update(conversations).set({ lastInboundAt: NOW }).run()
    flagNeedsHuman(db, conv.id)

    const data = getDashboardData(db, NOW)
    expect(data.totals).toEqual({ leads: 6, searches: 2, messagesSent: 1, repliesReceived: 1, chats: 1, waiting: 1 })
    expect(Object.fromEntries(data.leadStatus.map((g) => [g.key, g.count]))).toEqual({
      new: 2,
      contacted: 1,
      unreachable: 2,
      no_phone: 1,
    })
    expect(data.recentSearches.map((s) => s.keyword)).toEqual(['shisha', 'charcoal'])
    expect(data.waitingChats).toMatchObject([{ conversationId: conv.id, leadName: 'Acme', lastMessage: 'Price please?' }])
    expect(data.latestReplies).toMatchObject([{ conversationId: conv.id, leadName: 'Acme', body: 'Price please?' }])
  })
})

describe('dailyActivity', () => {
  it('counts leads, sent messages and replies per Jakarta day', () => {
    const db = testDb()
    // 2026-10-18 23:30 UTC is already 19 Oct in Jakarta (UTC+7).
    insertLead(db, { createdAt: new Date('2026-10-18T23:30:00Z') })
    insertLead(db, { createdAt: new Date('2026-10-17T03:00:00Z') })
    insertLead(db, { createdAt: new Date('2026-09-01T03:00:00Z') })
    const lead = insertLead(db, { createdAt: new Date('2026-10-17T03:00:00Z') })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'Halo' }, new Date('2026-10-19T02:00:00Z'))
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Ya?' }, new Date('2026-10-19T03:00:00Z'))

    const days = dailyActivity(db, NOW, 3)
    expect(days).toEqual([
      { day: '2026-10-17', leads: 2, sent: 0, replies: 0 },
      { day: '2026-10-18', leads: 0, sent: 0, replies: 0 },
      { day: '2026-10-19', leads: 1, sent: 1, replies: 1 },
    ])
  })
})
