import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { AiResponder } from '@/lib/ai/responder'
import { leads, messages, outbox } from '@/lib/db/schema'
import { AI_OPENER_TEMPLATE, instructionsForLead, startAiOutreach } from '@/lib/outreach/start'
import { getOutreachQueue, getOutreachStatus } from '@/lib/outreach/queue'
import { processOutbox } from '@/lib/queue/outbox'
import { updateSettings } from '@/lib/settings/repo'
import { testDb } from '../helpers/db'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-19T06:00:00Z') // 10:00 Dubai

function fakeAi(text = 'Hello Acme, we export coconut charcoal. Interested?') {
  const calls: unknown[] = []
  const ai: AiResponder = {
    respond: async () => ({ reply: 'x', intent: 'question' }),
    writeOpener: async (ctx) => {
      calls.push(ctx)
      return text
    },
  }
  return { ai, calls }
}

describe('AI outreach', () => {
  it('queues only eligible leads in an AI opener batch', () => {
    const db = testDb()
    const ok = insertLead(db)
    const noPhone = insertLead(db, { phoneE164: null, waStatus: 'no_phone' })
    expect(startAiOutreach(db, [ok.id, noPhone.id], null, NOW)).toMatchObject({ queued: 1, skipped: 1 })
    expect(db.select().from(outbox).all()).toMatchObject([{ leadId: ok.id, status: 'pending' }])
  })

  it('sends an AI-written opener as text and records it', async () => {
    const db = testDb()
    updateSettings(db, { productInfo: 'We export coconut charcoal.', aiInstructions: 'Ask for their monthly volume.' })
    const lead = insertLead(db, { name: 'Acme', city: 'Dubai', category: 'Pemasok', timezone: 'Asia/Dubai', kind: 'investor' })
    startAiOutreach(db, [lead.id], null, NOW)
    const wa = fakeWa()
    const ai = fakeAi()

    expect((await processOutbox(db, wa.client, NOW, ai.ai)).processed).toBe(true)

    expect(ai.calls).toEqual([
      { leadName: 'Acme', category: 'Pemasok', city: 'Dubai', country: 'AE', kind: 'investor', productInfo: 'We export coconut charcoal.', instructions: 'Ask for their monthly volume.' },
    ])
    expect(wa.calls).toEqual([{ kind: 'text', to: lead.phoneE164, body: 'Hello Acme, we export coconut charcoal. Interested?' }])
    expect(db.select().from(messages).get()).toMatchObject({ author: 'ai', direction: 'out', body: 'Hello Acme, we export coconut charcoal. Interested?' })
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.waStatus).toBe('contacted')
  })

  it('keeps the item pending for retry when the AI is not available', async () => {
    const db = testDb()
    const lead = insertLead(db, { timezone: 'Asia/Dubai' })
    startAiOutreach(db, [lead.id], null, NOW)
    const wa = fakeWa()
    await processOutbox(db, wa.client, NOW)
    expect(wa.calls).toEqual([])
    expect(db.select().from(outbox).get()).toMatchObject({ status: 'pending', attempts: 1 })
    expect(AI_OPENER_TEMPLATE).toBe('ai_opener')
  })
})

describe('getOutreachQueue', () => {
  it('counts pending, recently sent and failed first messages', () => {
    const db = testDb()
    const [a, b, c, d] = [insertLead(db), insertLead(db), insertLead(db), insertLead(db)]
    startAiOutreach(db, [a.id, b.id, c.id, d.id], null, NOW)
    db.update(outbox).set({ status: 'sent', sentAt: NOW }).where(eq(outbox.leadId, a.id)).run()
    db.update(outbox).set({ status: 'sent', sentAt: new Date(NOW.getTime() - 2 * 24 * 60 * 60_000) }).where(eq(outbox.leadId, b.id)).run()
    db.update(outbox).set({ status: 'failed' }).where(eq(outbox.leadId, c.id)).run()
    expect(getOutreachQueue(db, NOW)).toEqual({ pending: 1, sentLast24h: 1, failed: 1 })
  })
})

describe('per-batch instructions', () => {
  it('uses the batch brief for the opener and for later replies', async () => {
    const db = testDb()
    updateSettings(db, { aiInstructions: 'GLOBAL brief' })
    const lead = insertLead(db, { timezone: 'Asia/Dubai' })
    const other = insertLead(db, { timezone: 'Asia/Dubai' })
    startAiOutreach(db, [lead.id], 'We sell charcoal. Goal: book a call.', NOW)
    const wa = fakeWa()
    const ai = fakeAi()
    await processOutbox(db, wa.client, NOW, ai.ai)
    expect(ai.calls[0]).toMatchObject({ instructions: 'We sell charcoal. Goal: book a call.' })
    expect(instructionsForLead(db, lead.id, 'GLOBAL brief')).toBe('We sell charcoal. Goal: book a call.')
    expect(instructionsForLead(db, other.id, 'GLOBAL brief')).toBe('GLOBAL brief')
  })
})

describe('getOutreachStatus', () => {
  it('reports the next send time from the delay and queued items', () => {
    const db = testDb()
    expect(getOutreachStatus(db, NOW)).toMatchObject({ pending: 0, nextSendAt: null, paused: false, dailyCap: 20 })
    const lead = insertLead(db)
    startAiOutreach(db, [lead.id], 'brief', NOW)
    updateSettings(db, { nextAllowedAt: NOW.getTime() + 45_000 })
    expect(getOutreachStatus(db, NOW).nextSendAt).toEqual(new Date(NOW.getTime() + 45_000))
    db.update(outbox).set({ sendAfter: new Date(NOW.getTime() + 3_600_000) }).where(eq(outbox.leadId, lead.id)).run()
    expect(getOutreachStatus(db, NOW).nextSendAt).toEqual(new Date(NOW.getTime() + 3_600_000))
  })
})
