import { createCampaign } from '@/lib/campaigns/repo'
import { asc, desc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { campaigns, outbox } from '@/lib/db/schema'

/** Batches whose first message is written by the AI and sent as plain text (linked WhatsApp). */
export const AI_OPENER_TEMPLATE = 'ai_opener'

const dateLabel = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/**
 * Queues the chosen leads for an AI-written first message; ineligible leads are skipped.
 * `waAccountId` picks the number that sends them (and keeps their chats): one number, several
 * numbers taking turns (so the batch finishes sooner), or empty for the first connected one.
 */
export function startAiOutreach(
  db: Db,
  leadIds: number[],
  instructions: string | null = null,
  now: Date = new Date(),
  waAccountId: number | number[] | null = null,
  images?: string[],
) {
  const result = createCampaign(
    db,
    {
      name: `Chat AI ${dateLabel.format(now)}`,
      templateName: AI_OPENER_TEMPLATE,
      templateLang: 'auto',
      variables: [],
      leadIds,
      instructions,
      images,
    },
    now,
  )
  const senders = waAccountId === null ? [] : Array.isArray(waAccountId) ? waAccountId : [waAccountId]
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

