import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createCampaign, listCampaigns } from '@/lib/campaigns/repo'
import { conversations, leads, messages, optOuts, outbox, searchResults } from '@/lib/db/schema'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { saveLeads } from '@/lib/leads/repo'
import { createSearch } from '@/lib/searches/run'
import { tick } from '@/worker/tick'
import { testDb } from '../helpers/db'
import { fakeWa } from '../helpers/fakes'

const NOW = new Date('2026-10-19T06:00:00Z') // 10:00 Dubai

describe('Full Outreach Integration Flow', () => {
  it('executes full flow: search lead -> save -> campaign -> worker send -> webhook reply -> AI response -> opt out', async () => {
    const db = testDb()

    // 1. Lead Finder: search result saved as lead
    const searchId = createSearch(db, {
      keyword: 'charcoal',
      country: 'AE',
      city: 'Dubai',
      radiusM: 25000,
      maxResults: 20,
    })

    db.insert(searchResults).values({
      searchId,
      placeId: 'place-dubai-1',
      name: 'Gulf Charcoal LLC',
      city: 'Dubai',
      category: 'Pemasok batu bara',
      lat: 25.2,
      lng: 55.3,
      phoneRaw: '+971 50 123 4567',
    }).run()

    const { saved } = saveLeads(db, searchId, ['place-dubai-1'])
    expect(saved).toBe(1)

    const savedLead = db.select().from(leads).where(eq(leads.placeId, 'place-dubai-1')).get()!
    expect(savedLead.waStatus).toBe('new')
    expect(savedLead.phoneE164).toBe('+971501234567')

    // 2. Outreach Campaign: queue lead
    const { campaignId, queued } = createCampaign(db, {
      name: 'Dubai Q4 Charcoal Outreach',
      templateName: 'intro_b2b',
      templateLang: 'en_US',
      variables: [{ field: 'name' }, { field: 'city' }],
      leadIds: [savedLead.id],
    }, NOW)
    expect(queued).toBe(1)

    // 3. Worker Tick: Outbox sending
    const wa = fakeWa()
    const fakeAi = {
      async respond() {
        return { reply: 'Our pricing is $850/ton FOB Jakarta.', intent: 'question' as const }
      },
    }

    await tick({
      db,
      places: { textSearch: async () => ({}) },
      loadCities: () => [],
      wa: wa.client,
      ai: fakeAi,
      now: () => NOW,
    })

    expect(wa.calls).toHaveLength(1)
    expect(wa.calls[0]).toMatchObject({
      kind: 'template',
      to: '+971501234567',
      name: 'intro_b2b',
      params: ['Gulf Charcoal LLC', 'Dubai'],
    })

    const outboxItem = db.select().from(outbox).where(eq(outbox.campaignId, campaignId)).get()!
    expect(outboxItem.status).toBe('sent')
    expect(outboxItem.waMessageId).toBe('wamid.out1')

    // 4. Webhook: Delivery confirmation
    await handleWaEvents(db, [
      { kind: 'status', waMessageId: 'wamid.out1', status: 'delivered' },
    ], NOW)

    // 5. Webhook: Lead replies with an inquiry
    const replyTime = new Date(NOW.getTime() + 10 * 60_000) // 10 minutes later
    await handleWaEvents(db, [
      {
        kind: 'message',
        from: '971501234567',
        waMessageId: 'wamid.in.1',
        body: 'What is your price per ton?',
        timestamp: replyTime.getTime(),
      },
    ], replyTime)

    // 6. Worker Tick: Process AI Reply
    const processTime = new Date(replyTime.getTime() + 30_000)
    await tick({
      db,
      places: { textSearch: async () => ({}) },
      loadCities: () => [],
      wa: wa.client,
      ai: fakeAi,
      now: () => processTime,
    })

    expect(wa.calls).toHaveLength(2)
    expect(wa.calls[1]).toMatchObject({
      kind: 'text',
      to: '+971501234567',
      body: 'Our pricing is $850/ton FOB Jakarta.',
    })

    const leadAfterAi = db.select().from(leads).where(eq(leads.id, savedLead.id)).get()!
    expect(leadAfterAi.intent).toBe('question')

    // 7. Webhook: Lead says STOP (Opt-out)
    const optOutTime = new Date(processTime.getTime() + 60_000)
    await handleWaEvents(db, [
      {
        kind: 'message',
        from: '971501234567',
        waMessageId: 'wamid.in.2',
        body: 'stop please',
        timestamp: optOutTime.getTime(),
      },
    ], optOutTime)

    // Worker tick processes opt-out
    await tick({
      db,
      places: { textSearch: async () => ({}) },
      loadCities: () => [],
      wa: wa.client,
      ai: fakeAi,
      now: () => new Date(optOutTime.getTime() + 1000),
    })

    // Confirmation sent
    expect(wa.calls).toHaveLength(3)
    expect(wa.calls[2].kind).toBe('text')

    const leadFinal = db.select().from(leads).where(eq(leads.id, savedLead.id)).get()!
    expect(leadFinal.status).toBe('opted_out')
    expect(db.select().from(optOuts).where(eq(optOuts.phoneE164, '+971501234567')).all()).toHaveLength(1)
  })
})