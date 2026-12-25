import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { campaigns, outbox } from '@/lib/db/schema'
import { imagesForLead, instructionsForLead, startOutreach } from '@/lib/outreach/start'
import { getOutreachQueue, getOutreachStatus } from '@/lib/outreach/queue'
import { updateSettings } from '@/lib/settings/repo'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'
import { startBatch, TEMPLATE } from '../helpers/outreach'
import { linkWhatsApp } from '../helpers/wa'

const NOW = new Date('2026-10-19T06:00:00Z') // 10:00 Dubai

describe('startOutreach', () => {
  it('queues only eligible leads, with the template and the brief of the batch', () => {
    const db = testDb()
    const ok = insertLead(db)
    const noPhone = insertLead(db, { phoneE164: null, waStatus: 'no_phone' })
    const variables = [{ field: 'name' as const }, { text: 'Jepara' }]
    expect(
      startOutreach(db, { leadIds: [ok.id, noPhone.id], template: TEMPLATE, variables, instructions: 'Saya Dimas, jual kopi.', images: ['/api/media/uploads/a.jpg'] }, NOW),
    ).toMatchObject({ queued: 1, skipped: 1 })
    expect(db.select().from(outbox).all()).toMatchObject([{ leadId: ok.id, status: 'pending', waAccountId: null, sendAfter: NOW }])
    expect(db.select().from(campaigns).get()).toMatchObject({
      name: expect.stringContaining('Chat AI'),
      template: TEMPLATE,
      variableMap: variables,
      instructions: 'Saya Dimas, jual kopi.',
      status: 'running',
    })
    expect(imagesForLead(db, ok.id)).toEqual(['/api/media/uploads/a.jpg'])
    expect(imagesForLead(db, noPhone.id)).toEqual([])
  })

  it('shares the leads between the chosen numbers in turn', () => {
    const db = testDb()
    const [a, b] = [linkWhatsApp(db, '+628111'), linkWhatsApp(db, '+628222')]
    const leads = [1, 2, 3].map(() => insertLead(db).id)
    startBatch(db, leads, NOW, { waAccountIds: [a.id, b.id] })
    expect(db.select().from(outbox).all().map((o) => o.waAccountId)).toEqual([a.id, b.id, a.id])
  })
})

describe('getOutreachQueue', () => {
  it('counts pending, recently sent and failed first messages', () => {
    const db = testDb()
    const [a, b, c, d] = [insertLead(db), insertLead(db), insertLead(db), insertLead(db)]
    startBatch(db, [a.id, b.id, c.id, d.id], NOW)
    db.update(outbox).set({ status: 'sent', sentAt: NOW }).where(eq(outbox.leadId, a.id)).run()
    db.update(outbox).set({ status: 'sent', sentAt: new Date(NOW.getTime() - 2 * 24 * 60 * 60_000) }).where(eq(outbox.leadId, b.id)).run()
    db.update(outbox).set({ status: 'failed' }).where(eq(outbox.leadId, c.id)).run()
    expect(getOutreachQueue(db, NOW)).toEqual({ pending: 1, sentLast24h: 1, failed: 1 })
  })
})

describe('per-batch instructions', () => {
  it('uses the batch brief for later replies, else the global one', () => {
    const db = testDb()
    const [lead, blank, other] = [insertLead(db), insertLead(db), insertLead(db)]
    startBatch(db, [lead.id], NOW, { instructions: 'We sell charcoal. Goal: book a call.' })
    startBatch(db, [blank.id], NOW, { instructions: '  ' })
    expect(instructionsForLead(db, lead.id, 'GLOBAL brief')).toBe('We sell charcoal. Goal: book a call.')
    expect(instructionsForLead(db, blank.id, 'GLOBAL brief')).toBe('GLOBAL brief')
    expect(instructionsForLead(db, other.id, 'GLOBAL brief')).toBe('GLOBAL brief')
  })
})

describe('getOutreachStatus', () => {
  it('reports the next send time from the delay and queued items', () => {
    const db = testDb()
    expect(getOutreachStatus(db, NOW)).toMatchObject({ pending: 0, nextSendAt: null, paused: false, dailyCap: 20 })
    const lead = insertLead(db)
    startBatch(db, [lead.id], NOW)
    updateSettings(db, { nextAllowedAt: NOW.getTime() + 45_000 })
    expect(getOutreachStatus(db, NOW).nextSendAt).toEqual(new Date(NOW.getTime() + 45_000))
    db.update(outbox).set({ sendAfter: new Date(NOW.getTime() + 3_600_000) }).where(eq(outbox.leadId, lead.id)).run()
    expect(getOutreachStatus(db, NOW).nextSendAt).toEqual(new Date(NOW.getTime() + 3_600_000))
  })
})
