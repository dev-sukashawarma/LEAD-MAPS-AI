import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { AiResponder } from '@/lib/ai/responder'
import { leads, messages, optOuts, outbox, searchResults } from '@/lib/db/schema'
import { saveLeads } from '@/lib/leads/repo'
import { createSearch } from '@/lib/searches/run'
import { SendwiaWhatsApp } from '@/lib/sendwia/client'
import { accountLookup, pollInbound, pollStatuses, syncAccounts } from '@/lib/sendwia/sync'
import { parseSendwiaWebhook } from '@/lib/sendwia/events'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { tick } from '@/worker/tick'
import { testDb } from '../helpers/db'
import { startBatch, TEMPLATE } from '../helpers/outreach'
import { fakeSendwia, sendwiaInbound } from '../helpers/sendwia'

const NOW = new Date('2026-10-19T06:00:00Z') // 10:00 Dubai

describe('Full Outreach Integration Flow', () => {
  it('executes full flow: search lead -> save -> template through SendWia -> reply -> AI response -> opt out', async () => {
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

    // 2. WhatsApp: the official number comes from SendWia, and the lead is queued with a template
    const sendwia = fakeSendwia()
    await syncAccounts(db, sendwia.api)
    const wa = new SendwiaWhatsApp(db, sendwia.api)
    const sent = () => sendwia.to('POST /messages').map((r) => r.body)
    expect(startBatch(db, [savedLead.id], NOW, { template: TEMPLATE, variables: [{ field: 'name' }, { field: 'city' }] }).queued).toBe(1)

    // 3. Worker tick: the first message goes out
    const ai: AiResponder = { respond: async () => ({ reply: 'Our pricing is $850/ton FOB Jakarta.', intent: 'question' }) }
    const work = (at: Date) => tick({ db, places: { textSearch: async () => ({}) }, loadCities: () => [], wa, ai, now: () => at })
    await work(NOW)
    expect(sent()).toEqual([
      {
        from: 'acc_1',
        to: '971501234567',
        type: 'template',
        template_id: 44,
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'Gulf Charcoal LLC' }, { type: 'text', text: 'Dubai' }] }],
      },
    ])
    expect(db.select().from(outbox).get()).toMatchObject({ status: 'sent', waMessageId: 'wamid.s1' })
    expect(db.select().from(messages).get()!.body).toBe('Halo Gulf Charcoal LLC, kami supplier di Dubai. Boleh kirim katalog?')

    // 4. Without a public address the worker asks SendWia for delivery results and replies
    const replyTime = new Date(NOW.getTime() + 10 * 60_000)
    sendwia.routes['GET /messages'] = { data: [{ message_id: 'wamid.s1', status: 'delivered', error: null }], has_more: false }
    sendwia.routes['GET /messages/inbound'] = {
      data: [sendwiaInbound({ from: '971501234567', message_id: 'wamid.in.1', text: 'What is your price per ton?', received_at: replyTime.toISOString() })],
      has_more: false,
    }
    await pollStatuses(db, sendwia.api, replyTime)
    await pollInbound(db, sendwia.api, replyTime)
    expect(db.select().from(messages).all().map((m) => m.status)).toEqual(['delivered', null])

    // 5. Worker tick: the AI answers in free text, on the same number
    const processTime = new Date(replyTime.getTime() + 30_000)
    await work(processTime)
    expect(sent()).toHaveLength(2)
    expect(sent()[1]).toEqual({ from: 'acc_1', to: '971501234567', type: 'text', text: { body: 'Our pricing is $850/ton FOB Jakarta.' } })
    expect(db.select().from(leads).get()!.intent).toBe('question')

    // 6. With one, the same things arrive by webhook: the lead says STOP
    const optOutTime = new Date(processTime.getTime() + 60_000)
    const data = sendwiaInbound({ from: '971501234567', message_id: 'wamid.in.2', text: 'stop please', received_at: optOutTime.toISOString() })
    await handleWaEvents(db, [parseSendwiaWebhook({ type: 'message.received', data }, accountLookup(db))!], optOutTime)
    await work(new Date(optOutTime.getTime() + 1000))

    // One goodbye, and never again
    expect(sent()).toHaveLength(3)
    expect(sent()[2].type).toBe('text')
    expect(db.select().from(leads).get()!.status).toBe('opted_out')
    expect(db.select().from(optOuts).where(eq(optOuts.phoneE164, '+971501234567')).all()).toHaveLength(1)
    expect(startBatch(db, [savedLead.id], optOutTime)).toMatchObject({ queued: 0, skipped: 1 })
  })
})
