import { createCampaign } from '@/lib/campaigns/repo'
import type { Db } from '@/lib/db/client'

/** Batches whose first message is written by the AI and sent as plain text (linked WhatsApp). */
export const AI_OPENER_TEMPLATE = 'ai_opener'

const dateLabel = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Queues the chosen leads for an AI-written first message; ineligible leads are skipped. */
export function startAiOutreach(db: Db, leadIds: number[], now: Date = new Date()) {
  return createCampaign(
    db,
    {
      name: `Chat AI ${dateLabel.format(now)}`,
      templateName: AI_OPENER_TEMPLATE,
      templateLang: 'auto',
      variables: [],
      leadIds,
    },
    now,
  )
}
