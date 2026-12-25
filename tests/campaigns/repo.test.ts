import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  buildTemplateParams,
  createCampaign,
  finishCampaignIfEmpty,
  listCampaigns,
  listEligibleLeads,
  setCampaignStatus,
} from '@/lib/campaigns/repo'
import { campaigns, leads, optOuts, outbox } from '@/lib/db/schema'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'
import { TEMPLATE } from '../helpers/outreach'

const base = {
  name: 'UAE charcoal',
  template: TEMPLATE,
  variables: [{ field: 'name' as const }, { field: 'city' as const }],
}

describe('buildTemplateParams', () => {
  it('maps fields and fixed text, replacing blanks with "-"', () => {
    expect(
      buildTemplateParams([{ field: 'name' }, { field: 'city' }, { text: 'charcoal' }, { field: 'category' }], {
        name: 'Acme',
        city: null,
        category: '  ',
      }),
    ).toEqual(['Acme', '-', 'charcoal', '-'])
  })

  it('removes line breaks and runs of spaces, which Meta refuses', () => {
    expect(buildTemplateParams([{ field: 'name' }, { text: ' Kopi \n\t susu ' }], { name: 'Toko\nMaju     Jaya', city: null, category: null })).toEqual([
      'Toko Maju Jaya',
      'Kopi susu',
    ])
  })
})

describe('createCampaign', () => {
  it('queues only eligible leads', () => {
    const db = testDb()
    const ok = insertLead(db)
    const noPhone = insertLead(db, { phoneE164: null, waStatus: 'no_phone' })
    const optedOutStatus = insertLead(db, { status: 'opted_out' })
    const optedOutPhone = insertLead(db)
    db.insert(optOuts).values({ phoneE164: optedOutPhone.phoneE164!, reason: 'keyword' }).run()
    const first = createCampaign(db, { ...base, leadIds: [ok.id] })
    const again = insertLead(db)

    const res = createCampaign(db, {
      ...base,
      leadIds: [ok.id, noPhone.id, optedOutStatus.id, optedOutPhone.id, again.id],
    })

    expect(first).toMatchObject({ queued: 1, skipped: 0 })
    expect(res).toMatchObject({ queued: 1, skipped: 4 })
    const rows = db.select().from(outbox).where(eq(outbox.campaignId, res.campaignId)).all()
    expect(rows.map((r) => r.leadId)).toEqual([again.id])
    expect(rows[0].status).toBe('pending')
    expect(db.select().from(leads).where(eq(leads.id, again.id)).get()!.waStatus).toBe('queued')
    expect(db.select().from(campaigns).where(eq(campaigns.id, res.campaignId)).get()).toMatchObject({
      variableMap: base.variables,
      template: TEMPLATE,
      templateName: 'perkenalan',
      templateLang: 'id',
    })
  })
})

describe('campaign status & summaries', () => {
  it('pauses, resumes, finishes and counts', () => {
    const db = testDb()
    const a = insertLead(db)
    const b = insertLead(db)
    const { campaignId } = createCampaign(db, { ...base, leadIds: [a.id, b.id] })

    setCampaignStatus(db, campaignId, 'paused')
    expect(listCampaigns(db)[0]).toMatchObject({ status: 'paused', pending: 2, sent: 0, failed: 0 })
    setCampaignStatus(db, campaignId, 'running')

    db.update(outbox).set({ status: 'sent' }).where(eq(outbox.leadId, a.id)).run()
    finishCampaignIfEmpty(db, campaignId)
    expect(listCampaigns(db)[0].status).toBe('running')

    db.update(outbox).set({ status: 'failed' }).where(eq(outbox.leadId, b.id)).run()
    finishCampaignIfEmpty(db, campaignId)
    expect(listCampaigns(db)[0]).toMatchObject({ status: 'done', pending: 0, sent: 1, failed: 1 })

    setCampaignStatus(db, campaignId, 'running')
    expect(listCampaigns(db)[0].status).toBe('done')
  })

  it('lists eligible leads only', () => {
    const db = testDb()
    const ok = insertLead(db)
    insertLead(db, { waStatus: 'contacted' })
    insertLead(db, { phoneE164: null, waStatus: 'no_phone' })
    insertLead(db, { status: 'opted_out' })
    expect(listEligibleLeads(db).map((l) => l.id)).toEqual([ok.id])
  })
})