import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createCampaign } from '@/lib/campaigns/repo'
import { campaigns, leads, messages, outbox, settings } from '@/lib/db/schema'
import { processOutbox } from '@/lib/queue/outbox'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { WaApiError } from '@/lib/whatsapp/client'
import { testDb } from '../helpers/db'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-19T06:00:00Z') // 10:00 Dubai

describe('processOutbox', () => {
  it('sends pending outbox item and creates message and conversation', async () => {
    const db = testDb()
    const lead = insertLead(db, { timezone: 'Asia/Dubai' })
    const { campaignId } = createCampaign(db, {
      name: 'Camp 1',
      templateName: 'intro',
      templateLang: 'en_US',
      variables: [{ field: 'name' }],
      leadIds: [lead.id],
    }, NOW)

    const wa = fakeWa()
    const res = await processOutbox(db, wa.client, NOW)
    expect(res.processed).toBe(true)
    expect(wa.calls).toHaveLength(1)
    expect(wa.calls[0]).toMatchObject({ kind: 'template', to: lead.phoneE164, name: 'intro', params: [lead.name] })

    const item = db.select().from(outbox).where(eq(outbox.campaignId, campaignId)).get()!
    expect(item.status).toBe('sent')
    expect(item.waMessageId).toBe('wamid.out1')
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.waStatus).toBe('contacted')

    const msgs = db.select().from(messages).all()
    expect(msgs).toHaveLength(1)
    expect(msgs[0]).toMatchObject({ author: 'template', waMessageId: 'wamid.out1' })

    const s = getSettings(db)
    expect(s.nextAllowedAt).toBeGreaterThan(NOW.getTime())
  })

  it('delays send if outside working hours', async () => {
    const db = testDb()
    const lead = insertLead(db, { timezone: 'Asia/Dubai' })
    createCampaign(db, {
      name: 'Camp 1',
      templateName: 'intro',
      templateLang: 'en_US',
      variables: [],
      leadIds: [lead.id],
    }, NOW)

    const nightTime = new Date('2026-10-19T18:00:00Z') // 22:00 Dubai
    const wa = fakeWa()
    const res = await processOutbox(db, wa.client, nightTime)
    expect(res.processed).toBe(false)
    expect(wa.calls).toHaveLength(0)

    const item = db.select().from(outbox).all()[0]
    expect(item.status).toBe('pending')
    expect(item.sendAfter.getTime()).toBeGreaterThan(nightTime.getTime())
  })

  it('handles invalid_recipient without retry', async () => {
    const db = testDb()
    const lead = insertLead(db)
    createCampaign(db, {
      name: 'Camp 1',
      templateName: 'intro',
      templateLang: 'en_US',
      variables: [],
      leadIds: [lead.id],
    }, NOW)

    const wa = fakeWa(() => new WaApiError(400, 131026, 'Message undeliverable'))
    await processOutbox(db, wa.client, NOW)

    const item = db.select().from(outbox).all()[0]
    expect(item.status).toBe('failed')
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.waStatus).toBe('invalid')
  })

  it('pauses globally on spam or auth error', async () => {
    const db = testDb()
    const lead = insertLead(db)
    createCampaign(db, {
      name: 'Camp 1',
      templateName: 'intro',
      templateLang: 'en_US',
      variables: [],
      leadIds: [lead.id],
    }, NOW)

    const wa = fakeWa(() => new WaApiError(400, 131048, 'Spam rate limit'))
    await processOutbox(db, wa.client, NOW)

    const s = getSettings(db)
    expect(s.globalPause).toBe(true)
    expect(s.pauseReason).toContain('Spam rate limit')
  })

  it('sends attached campaign promo photos after opener', async () => {
    const db = testDb()
    const lead = insertLead(db, { timezone: 'Asia/Dubai' })
    createCampaign(db, {
      name: 'Camp with Photos',
      templateName: 'ai_opener',
      templateLang: 'auto',
      variables: [],
      leadIds: [lead.id],
      instructions: 'Halo dari toko kami',
      images: ['/api/media/uploads/promo1.jpg', '/api/media/uploads/promo2.jpg'],
    }, NOW)

    const wa = fakeWa()
    const ai = {
      writeOpener: async () => 'Halo, ini pesan pembuka dari kami!',
    }
    const res = await processOutbox(db, wa.client, NOW, ai as any)
    expect(res.processed).toBe(true)
    expect(wa.calls).toHaveLength(3) // 1 text + 2 images
    expect(wa.calls[0]).toMatchObject({ kind: 'text', to: lead.phoneE164, body: 'Halo, ini pesan pembuka dari kami!' })
    expect(wa.calls[1]).toMatchObject({ kind: 'image', to: lead.phoneE164, image: '/api/media/uploads/promo1.jpg' })
    expect(wa.calls[2]).toMatchObject({ kind: 'image', to: lead.phoneE164, image: '/api/media/uploads/promo2.jpg' })

    const msgs = db.select().from(messages).all()
    expect(msgs).toHaveLength(3)
    expect(msgs[1].mediaUrl).toBe('/api/media/uploads/promo1.jpg')
    expect(msgs[2].mediaUrl).toBe('/api/media/uploads/promo2.jpg')
  })
})