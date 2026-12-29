import type { AiResponder } from '@/lib/ai/responder'
import { processHumanAlerts } from '@/lib/alerts/human'
import { deliverHandoffs } from '@/lib/chatgercep/handoff'
import { processManualReplies } from '@/lib/conversations/repo'
import { processEnrichment } from '@/lib/enrich/run'
import type { EnrichDeps } from '@/lib/enrich/website'
import type { Db } from '@/lib/db/client'
import { processAiJobs, pruneDoneJobs, recoverUnansweredChats } from '@/lib/inbound/ai-jobs'
import { watchHandedChats } from '@/lib/inbound/handed-chats'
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
  /** No openers for now: ChatGercep should answer them but is not connected yet (see ServerKeys). */
  holdOpeners?: boolean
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
  /**
   * Slow jobs (Google searches, reading websites, investor checks) run here in the background,
   * one of each kind at a time, so they never hold up sending and replies. Without it (tests)
   * they run inline.
   */
  background?: Map<string, Promise<void>>
  /** When unanswered chats were last looked for (and old jobs pruned); set by tick(). */
  lastRecoveryAt?: number
  /** When chats waiting for a person were last checked for owner alerts; set by tick(). */
  lastAlertsAt?: number
}

/** Runs a slow job without waiting for it, unless one of the same kind is still running. */
async function slow(ctx: WorkerContext, kind: string, job: () => Promise<unknown>): Promise<void> {
  const run = () => job().then(() => undefined, (err) => console.error(`${kind} failed:`, err))
  if (!ctx.background) return run()
  if (ctx.background.has(kind)) return
  const running = run().finally(() => ctx.background!.delete(kind))
  ctx.background.set(kind, running)
}

const EMAIL_POLL_MS = 60_000
/** Unanswered chats are a slow safety net; looking for them every tick kept the worker busy. */
const RECOVERY_INTERVAL_MS = 5 * 60_000
/** Owner alerts look at every chat; a few seconds' delay is fine, so they are checked less often. */
const ALERTS_INTERVAL_MS = 15_000

export async function tick(ctx: WorkerContext): Promise<void> {
  const now = ctx.now ? ctx.now() : new Date()

  // 1. Read photos leads sent (transfer proofs, products), then answer chats
  if (ctx.ai) {
    await readLeadPhotos(ctx.db, ctx.ai, now).catch((err) => console.error('Reading lead photos failed:', err))
  }
  // Every few minutes: drop old finished jobs (also while WhatsApp is offline) and follow up unanswered chats.
  const recoveryDue = ctx.lastRecoveryAt === undefined || now.getTime() - ctx.lastRecoveryAt >= RECOVERY_INTERVAL_MS
  if (recoveryDue) {
    ctx.lastRecoveryAt = now.getTime()
    try {
      pruneDoneJobs(ctx.db, now)
    } catch (err) {
      console.error('Pruning old jobs failed:', err)
    }
  }
  // Chats ChatGercep answers: flag the ones it left waiting. Works without an AI key and while offline.
  try {
    watchHandedChats(ctx.db, now)
  } catch (err) {
    console.error('Watching ChatGercep chats failed:', err)
  }
  if (ctx.wa && ctx.ai) {
    if (recoveryDue) {
      try {
        recoverUnansweredChats(ctx.db, now)
      } catch (err) {
        console.error('Recovering unanswered chats failed:', err)
      }
    }
    await processAiJobs(ctx.db, ctx.wa, ctx.ai, now)
  }

  // 2. Send manual replies waiting for the linked device, then the next queued first message
  await processManualReplies(ctx.db, ctx.wa, now)
  if (ctx.wa && !ctx.holdOpeners) await processOutbox(ctx.db, ctx.wa, now)
  await deliverHandoffs(ctx.db, now).catch((err) => console.error('Reporting openers to ChatGercep failed:', err))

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
  if (ctx.lastAlertsAt === undefined || now.getTime() - ctx.lastAlertsAt >= ALERTS_INTERVAL_MS) {
    ctx.lastAlertsAt = now.getTime()
    try {
      await processHumanAlerts(ctx.db, { wa: ctx.wa, telegram: ctx.telegram, appUrl: ctx.appUrl }, now)
    } catch (err) {
      console.error('Human alerts failed:', err)
    }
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

  // Slow work below runs in the background so openers keep their exact pace.
  // Check that places from investor searches are real investors
  const ai = ctx.ai
  if (ai) await slow(ctx, 'Investor check', () => processInvestorChecks(ctx.db, ai, ctx.enrich))

  // 3. Look up emails/LinkedIn for a few saved leads
  const enrich = ctx.enrich
  if (enrich) await slow(ctx, 'Enrichment', () => processEnrichment(ctx.db, enrich))

  // 4. Fill in ratings for leads saved before searches returned them
  await slow(ctx, 'Lead details', () => processLeadDetails(ctx.db, ctx.places))

  // 5. Process search jobs
  if (!ctx.background?.has('Search')) {
    const searchId = claimNextSearch(ctx.db)
    if (searchId !== null) await slow(ctx, 'Search', () => runSearchJob(ctx.db, searchId, ctx))
  }
}