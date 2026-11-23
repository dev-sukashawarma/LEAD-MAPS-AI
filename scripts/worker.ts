import type { Db } from '@/lib/db/client'
import { defaultEnrichDeps } from '@/lib/enrich/website'
import { loadCities } from '@/lib/places/cities'
import type { PlacesClient } from '@/lib/places/types'
import { aiConfigKey, resolveAiConfig, resolvePlacesKey } from '@/lib/ai/config'
import { getAiResponder, getPlacesClient, getWhatsAppClient } from '@/lib/services'
import { emailConfigKey, resolveEmailConfig } from '@/lib/email/config'
import { createEmailClients } from '@/lib/email/clients'
import { createTelegramClient } from '@/lib/telegram/client'
import { processTelegramUpdates } from '@/lib/telegram/monitor'
import { ensureFirstAccount } from '@/lib/wa-accounts/repo'
import type { WhatsAppClient } from '@/lib/whatsapp/client'
import { listWorkspaces, MAIN_WORKSPACE, workspaceDb, workspaceSessionDir } from '@/lib/workspaces'
import { WhatsAppAccounts } from '@/worker/wa-accounts'
import { tick, type WorkerContext } from '@/worker/tick'

// Short cycle so lead replies are picked up quickly; each tick is cheap when idle.
const INTERVAL_MS = 2000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** One workspace's share of the worker: its database, WhatsApp numbers and mailbox. */
type Runner = { slug: string; db: Db; ctx: WorkerContext; whatsapp: WhatsAppAccounts; emailKey: string; aiKey: string; placesKey: string }

/** Searches fail with a clear message until the customer saves a Google key in Pengaturan. */
const noPlaces: PlacesClient = {
  async textSearch() {
    throw new Error('API key Google belum diisi. Buka Pengaturan → Kunci API, isi API key Google Places, lalu jalankan pencarian lagi.')
  },
}

async function main() {
  const hasCloudWa = Boolean(process.env.WA_PHONE_NUMBER_ID && process.env.WA_ACCESS_TOKEN)
  const cloudWa = hasCloudWa ? getWhatsAppClient() : undefined
  // Shared by every workspace: city lists, website reading and the one Telegram bot.
  // Google Maps and the AI use each workspace's own keys (see refreshKeys).
  const shared = {
    loadCities: (country: string) => loadCities(country),
    enrich: defaultEnrichDeps,
    telegram: process.env.TELEGRAM_BOT_TOKEN ? createTelegramClient(process.env.TELEGRAM_BOT_TOKEN) : undefined,
    appUrl: process.env.APP_URL || undefined,
  }

  const runners = new Map<string, Runner>()
  /** Opens workspaces added since the last loop (a login created in Pengaturan). */
  function refreshRunners() {
    for (const slug of listWorkspaces()) {
      if (runners.has(slug)) continue
      const db = workspaceDb(slug)
      const sessionBase = workspaceSessionDir(slug)
      // The WhatsApp Cloud API (and an SMTP mailbox from the environment) belong to the main workspace.
      const cloud: WhatsAppClient | undefined = slug === MAIN_WORKSPACE ? cloudWa : undefined
      ensureFirstAccount(db, sessionBase)
      runners.set(slug, {
        slug,
        db,
        ctx: { db, ...shared, places: noPlaces, wa: cloud, background: new Map() },
        whatsapp: new WhatsAppAccounts(db, cloud, sessionBase),
        emailKey: '',
        aiKey: '',
        placesKey: '',
      })
      console.log(`Workspace ${slug} started`)
    }
  }

  // The mailbox can be connected or changed from the Email AI page at any time.
  function refreshEmail(runner: Runner) {
    const config = resolveEmailConfig(runner.db, runner.slug === MAIN_WORKSPACE ? process.env : {})
    const key = emailConfigKey(config)
    if (key === runner.emailKey) return
    runner.emailKey = key
    runner.ctx.email = config ? createEmailClients(config) : undefined
    console.log(`[${runner.slug}] ${config ? `Email AI connected as ${config.from}` : 'Email AI not connected'}`)
  }

  // The customer can save or change their Google and AI keys in Pengaturan at any time.
  function refreshKeys(runner: Runner) {
    const aiKey = aiConfigKey(resolveAiConfig(runner.db))
    if (aiKey !== runner.aiKey) {
      runner.aiKey = aiKey
      runner.ctx.ai = getAiResponder(runner.db) ?? undefined
      console.log(`[${runner.slug}] ${runner.ctx.ai ? 'AI ready' : 'AI not set up (Pengaturan → Kunci API)'}`)
    }
    const placesKey = resolvePlacesKey(runner.db)
    if (placesKey !== runner.placesKey) {
      runner.placesKey = placesKey
      runner.ctx.places = getPlacesClient(runner.db) ?? noPlaces
      console.log(`[${runner.slug}] ${placesKey ? 'Google Places key ready' : 'Google Places key not set'}`)
    }
  }

  let stopping = false
  const shutdown = () => {
    if (stopping) return
    stopping = true
    console.log('Stopping worker...')
    // The WhatsApp socket keeps the event loop alive, so exit explicitly.
    setTimeout(() => process.exit(0), 2000)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)

  console.log('LeadMap-AI worker started')
  if (hasCloudWa) console.log('WhatsApp Cloud API configured')
  if (shared.telegram) console.log('Telegram monitoring configured')

  while (!stopping) {
    try {
      refreshRunners()
    } catch (err) {
      console.error('Opening workspaces failed:', err)
    }
    for (const runner of runners.values()) {
      try {
        refreshEmail(runner)
        refreshKeys(runner)
        await runner.whatsapp.sync()
        runner.ctx.wa = runner.whatsapp.isConnected() ? runner.whatsapp : runner.slug === MAIN_WORKSPACE ? cloudWa : undefined
        await tick(runner.ctx)
      } catch (err) {
        console.error(`[${runner.slug}] Worker tick failed:`, err)
      }
    }
    // One bot for everyone: its messages are read once and routed to the right workspace.
    if (shared.telegram) {
      await processTelegramUpdates(
        [...runners.values()].map((r) => r.db),
        shared.telegram,
        shared.appUrl,
      ).catch((err) => console.error('Telegram updates failed:', err))
    }
    await sleep(INTERVAL_MS)
  }
}

main()
