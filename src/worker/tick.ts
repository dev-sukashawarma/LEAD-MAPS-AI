import type { AiResponder } from '@/lib/ai/responder'
import { processHumanAlerts } from '@/lib/alerts/human'
import { processManualReplies } from '@/lib/conversations/repo'
import { processEnrichment } from '@/lib/enrich/run'
import type { EnrichDeps } from '@/lib/enrich/website'
import type { Db } from '@/lib/db/client'
import { processAiJobs } from '@/lib/inbound/ai-jobs'
import { readLeadPhotos } from '@/lib/inbound/photos'
import { processLeadDetails } from '@/lib/places/details'
import type { City, PlacesClient } from '@/lib/places/types'
import { processOutbox } from '@/lib/queue/outbox'
import { processInvestorChecks } from '@/lib/searches/investor-check'
import { claimNextSearch, runSearchJob } from '@/lib/searches/run'
import type { EmailInbox } from '@/lib/email/inbox'
import type { EmailSender } from '@/lib/email/sender'
import { pollEmailInbox, processEmailOutbox, processEmailReplies } from '@/lib/email/worker'
import { getSettings } from '@/lib/settings/repo'
import type { TelegramClient } from '@/lib/telegram/client'
import { forwardEmailsToTelegram, forwardToTelegram } from '@/lib/telegram/monitor'
import type { WhatsAppClient } from '@/lib/whatsapp/client'

export type WorkerContext = {
  db: Db
  places: PlacesClient
  loadCities: (country: string) => City[]
  wa?: WhatsAppClient
  ai?: AiResponder
  /** When set, look up emails/LinkedIn from lead websites. */
  enrich?: EnrichDeps
  /** Mailbox for Email AI (SMTP + IMAP); unset until the env is configured. */
  email?: { sender: EmailSender; inbox: EmailInbox }
  /** When set, mirror chats to the paired Telegram chat. */
  telegram?: TelegramClient
  /** Public address of the web app, for links in Telegram alerts. */
  appUrl?: string
  now?: () => Date
}

const EMAIL_POLL_MS = 60_000

export async function tick(ctx: WorkerContext): Promise<void> {
  const now = ctx.now ? ctx.now() : new Date()

  // 1. Read photos leads sent (transfer proofs, products), then answer chats
  if (ctx.ai) {
    await readLeadPhotos(ctx.db, ctx.ai, now).catch((err) => console.error('Reading lead photos failed:', err))
  }
  if (ctx.wa && ctx.ai) {
    await processAiJobs(ctx.db, ctx.wa, ctx.ai, now)
  }

  // 2. Send manual replies typed in the Inbox, then pending outbox messages
  if (ctx.wa) {
    await processManualReplies(ctx.db, ctx.wa)
    await processOutbox(ctx.db, ctx.wa, now, ctx.ai)
  }

  // Email AI: read replies about once a minute, answer them, then send queued first emails.
  // A mail server problem is recorded for the Email AI page and never stops WhatsApp.
  if (ctx.email && ctx.ai) {
    try {
      const { emailLastCheckAt } = getSettings(ctx.db)
      if (emailLastCheckAt === null || now.getTime() - emailLastCheckAt >= EMAIL_POLL_MS) {
        await pollEmailInbox(ctx.db, ctx.email.inbox, now)
      }
    } catch (err) {
      console.error('Email inbox check failed:', err)
    }
    try {
      await processEmailReplies(ctx.db, ctx.email.sender, ctx.ai, now)
      await processEmailOutbox(ctx.db, ctx.email.sender, ctx.ai, now)
    } catch (err) {
      console.error('Email sending failed:', err)
    }
  }

  // Tell the owner (Telegram and/or their own WhatsApp) when a chat needs a person.
  try {
    await processHumanAlerts(ctx.db, { wa: ctx.wa, telegram: ctx.telegram, appUrl: ctx.appUrl })
  } catch (err) {
    console.error('Human alerts failed:', err)
  }

  // Telegram monitoring is best effort: a Telegram outage must not stop sending or replies.
  // Messages to the bot are read once for all workspaces by the worker loop (one bot, one inbox).
  if (ctx.telegram) {
    try {
      await forwardToTelegram(ctx.db, ctx.telegram, ctx.appUrl)
      await forwardEmailsToTelegram(ctx.db, ctx.telegram, ctx.appUrl)
    } catch (err) {
      console.error('Telegram monitoring failed:', err)
    }
  }

  // Check that places from investor searches are real investors
  if (ctx.ai) {
    await processInvestorChecks(ctx.db, ctx.ai, ctx.enrich)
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