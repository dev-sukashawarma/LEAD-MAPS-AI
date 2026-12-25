import { createCampaign } from '@/lib/campaigns/repo'
import { asc, desc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { campaigns, outbox, type VariableSource } from '@/lib/db/schema'
import type { CampaignTemplate } from '@/lib/sendwia/templates'

const dateLabel = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export type StartOutreachInput = {
  leadIds: number[]
  template: CampaignTemplate
  /** One source per template variable, in order. */
  variables: VariableSource[]
  /** Brief for the AI's replies in this batch. */
  instructions?: string | null
  /** Numbers that send, taking turns; empty means the first connected one. A lead's chat stays on its number. */
  waAccountIds?: number[]
  images?: string[]
}

/** Queues an opening template for the chosen leads; ineligible leads are skipped. The AI answers whoever replies. */
export function startOutreach(db: Db, input: StartOutreachInput, now: Date = new Date()) {
  const result = createCampaign(
    db,
    {
      name: `Chat AI ${dateLabel.format(now)}`,
      template: input.template,
      variables: input.variables,
      leadIds: input.leadIds,
      instructions: input.instructions,
      images: input.images,
    },
    now,
  )
  const senders = input.waAccountIds ?? []
  if (senders.length > 0) {
    const rows = db.select({ id: outbox.id }).from(outbox).where(eq(outbox.campaignId, result.campaignId)).orderBy(asc(outbox.id)).all()
    rows.forEach((row, i) => {
      db.update(outbox).set({ waAccountId: senders[i % senders.length] }).where(eq(outbox.id, row.id)).run()
    })
  }
  return result
}

/** Brief of the latest batch that contacted this lead, falling back to the global one. */
export function instructionsForLead(db: Db, leadId: number, fallback: string): string {
  const row = db
    .select({ instructions: campaigns.instructions })
    .from(outbox)
    .innerJoin(campaigns, eq(outbox.campaignId, campaigns.id))
    .where(eq(outbox.leadId, leadId))
    .orderBy(desc(outbox.id))
    .get()
  return row?.instructions?.trim() ? row.instructions : fallback
}

/** Promo / product images attached to the latest batch that contacted this lead. */
export function imagesForLead(db: Db, leadId: number): string[] {
  const row = db
    .select({ images: campaigns.images })
    .from(outbox)
    .innerJoin(campaigns, eq(outbox.campaignId, campaigns.id))
    .where(eq(outbox.leadId, leadId))
    .orderBy(desc(outbox.id))
    .get()
  return row?.images && Array.isArray(row.images) ? row.images : []
}

