import type { Db } from '@/lib/db/client'
import { startOutreach, type StartOutreachInput } from '@/lib/outreach/start'
import type { CampaignTemplate } from '@/lib/sendwia/templates'

/** An approved template with two variables, as a batch remembers it. */
export const TEMPLATE: CampaignTemplate = {
  id: 44,
  name: 'perkenalan',
  language: 'id',
  body: 'Halo {{var1}}, kami supplier di {{var2}}. Boleh kirim katalog?',
  keys: ['var1', 'var2'],
}

/** One without variables. */
export const PLAIN_TEMPLATE: CampaignTemplate = { id: 45, name: 'sapaan', language: 'id', body: 'Halo Kak, boleh kenalan?', keys: [] }

/** Queues a first message for these leads with the plain template, unless told otherwise. */
export function startBatch(db: Db, leadIds: number[], now?: Date, extra: Partial<Omit<StartOutreachInput, 'leadIds'>> = {}) {
  return startOutreach(db, { leadIds, template: PLAIN_TEMPLATE, variables: [], ...extra }, now)
}
