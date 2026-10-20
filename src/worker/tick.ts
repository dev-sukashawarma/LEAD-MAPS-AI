import type { AiResponder } from '@/lib/ai/responder'
import { processManualReplies } from '@/lib/conversations/repo'
import { processEnrichment } from '@/lib/enrich/run'
import type { EnrichDeps } from '@/lib/enrich/website'
import type { Db } from '@/lib/db/client'
import { processAiJobs } from '@/lib/inbound/ai-jobs'
import { processLeadDetails } from '@/lib/places/details'
import type { City, PlacesClient } from '@/lib/places/types'
import { processOutbox } from '@/lib/queue/outbox'
import { claimNextSearch, runSearchJob } from '@/lib/searches/run'
import type { WhatsAppClient } from '@/lib/whatsapp/client'

export type WorkerContext = {
  db: Db
  places: PlacesClient
  loadCities: (country: string) => City[]
  wa?: WhatsAppClient
  ai?: AiResponder
  /** When set, look up emails/LinkedIn from lead websites. */
  enrich?: EnrichDeps
  now?: () => Date
}

export async function tick(ctx: WorkerContext): Promise<void> {
  const now = ctx.now ? ctx.now() : new Date()

  // 1. Process AI reply background jobs (priority over outbox)
  if (ctx.wa && ctx.ai) {
    await processAiJobs(ctx.db, ctx.wa, ctx.ai, now)
  }

  // 2. Send manual replies typed in the Inbox, then pending outbox messages
  if (ctx.wa) {
    await processManualReplies(ctx.db, ctx.wa)
    await processOutbox(ctx.db, ctx.wa, now, ctx.ai)
  }

  // 3. Look up emails/LinkedIn for a few saved leads
  if (ctx.enrich) {
    await processEnrichment(ctx.db, ctx.enrich)
  }

  // 4. Fill in ratings for leads saved before searches returned them
  await processLeadDetails(ctx.db, ctx.places)

  // 5. Process search jobs
  const searchId = claimNextSearch(ctx.db)
  if (searchId !== null) {
    await runSearchJob(ctx.db, searchId, ctx)
  }
}