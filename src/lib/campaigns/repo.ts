import { and, count, desc, eq, inArray, isNotNull, ne } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  campaigns,
  leads,
  optOuts,
  outbox,
  type Campaign,
  type Lead,
  type VariableSource,
} from '@/lib/db/schema'
import type { CampaignTemplate } from '@/lib/sendwia/templates'

export type CreateCampaignInput = {
  name: string
  /** The Meta-approved template that opens each chat. */
  template: CampaignTemplate
  variables: VariableSource[]
  leadIds: number[]
  instructions?: string | null
  images?: string[] | null
}

export type CampaignSummary = Campaign & { pending: number; sent: number; failed: number }

/** Values for the template's variables. Meta refuses empty ones, line breaks and long runs of spaces. */
export function buildTemplateParams(
  vars: VariableSource[],
  lead: Pick<Lead, 'name' | 'city' | 'category'>,
): string[] {
  return vars.map((v) => {
    const value = 'text' in v ? v.text : (lead[v.field] ?? '')
    return value.replace(/\s+/g, ' ').trim() || '-'
  })
}

export function createCampaign(
  db: Db,
  input: CreateCampaignInput,
  now: Date = new Date(),
): { campaignId: number; queued: number; skipped: number } {
  return db.transaction((tx) => {
    const campaignId = tx
      .insert(campaigns)
      .values({
        name: input.name,
        templateName: input.template.name,
        templateLang: input.template.language,
        template: input.template,
        variableMap: input.variables,
        instructions: input.instructions ?? null,
        images: input.images && input.images.length > 0 ? input.images : null,
      })
      .returning({ id: campaigns.id })
      .get().id

    const candidates =
      input.leadIds.length > 0
        ? tx.select().from(leads).where(inArray(leads.id, input.leadIds)).all()
        : []
    const optedOut = new Set(
      tx.select({ phone: optOuts.phoneE164 }).from(optOuts).all().map((r) => r.phone),
    )

    // Two Google Maps listings often share one phone; that person gets a single opener.
    const takenPhones = new Set(
      tx
        .select({ phone: leads.phoneE164 })
        .from(outbox)
        .innerJoin(leads, eq(outbox.leadId, leads.id))
        .where(ne(outbox.status, 'failed'))
        .all()
        .map((r) => r.phone),
    )

    let queued = 0
    for (const lead of candidates) {
      if (lead.status !== 'active' || lead.waStatus !== 'new' || !lead.phoneE164) continue
      if (optedOut.has(lead.phoneE164) || takenPhones.has(lead.phoneE164)) continue
      const result = tx
        .insert(outbox)
        .values({ campaignId, leadId: lead.id, sendAfter: now })
        .onConflictDoNothing()
        .run()
      if (result.changes > 0) {
        queued++
        takenPhones.add(lead.phoneE164)
        tx.update(leads).set({ waStatus: 'queued' }).where(eq(leads.id, lead.id)).run()
      }
    }
    return { campaignId, queued, skipped: input.leadIds.length - queued }
  })
}

export function setCampaignStatus(db: Db, id: number, status: 'running' | 'paused'): void {
  db.update(campaigns)
    .set({ status })
    .where(and(eq(campaigns.id, id), ne(campaigns.status, 'done')))
    .run()
}

export function finishCampaignIfEmpty(db: Db, campaignId: number): void {
  const open = db
    .select({ n: count() })
    .from(outbox)
    .where(and(eq(outbox.campaignId, campaignId), inArray(outbox.status, ['pending', 'sending'])))
    .get()
  if ((open?.n ?? 0) === 0) {
    db.update(campaigns)
      .set({ status: 'done' })
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.status, 'running')))
      .run()
  }
}

export function listCampaigns(db: Db): CampaignSummary[] {
  const rows = db.select().from(campaigns).orderBy(desc(campaigns.id)).all()
  const counts = db
    .select({ campaignId: outbox.campaignId, status: outbox.status, n: count() })
    .from(outbox)
    .groupBy(outbox.campaignId, outbox.status)
    .all()
  return rows.map((c) => {
    const n = (status: string) =>
      counts.filter((r) => r.campaignId === c.id && r.status === status).reduce((a, r) => a + r.n, 0)
    return { ...c, pending: n('pending') + n('sending'), sent: n('sent'), failed: n('failed') }
  })
}

export function listEligibleLeads(db: Db): Lead[] {
  return db
    .select()
    .from(leads)
    .where(and(eq(leads.waStatus, 'new'), eq(leads.status, 'active'), isNotNull(leads.phoneE164)))
    .orderBy(desc(leads.id))
    .all()
}