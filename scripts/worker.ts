import type { Db } from '@/lib/db/client'
import { defaultEnrichDeps } from '@/lib/enrich/website'
import { loadCities } from '@/lib/places/cities'
import type { PlacesClient } from '@/lib/places/types'
import { aiConfigKey, resolveAiConfig, resolvePlacesKey } from '@/lib/ai/config'
import { getAiResponder, getPlacesClient } from '@/lib/services'
import { emailConfigKey, resolveEmailConfig } from '@/lib/email/config'
import { createEmailClients } from '@/lib/email/clients'
import { createTelegramClient } from '@/lib/telegram/client'
import { processTelegramUpdates } from '@/lib/telegram/monitor'
import { businesses } from '@/lib/sendwia/server-keys'
import { listWorkspaces, MAIN_WORKSPACE, workspaceDb, workspaceLinkDir } from '@/lib/workspaces'
import { ReplyLinks } from '@/worker/reply-link'
import { SendwiaLink } from '@/worker/sendwia'
import { ServerKeys } from '@/worker/server-keys'
import { tick, type WorkerContext } from '@/worker/tick'

// Short cycle so lead replies are picked up quickly; each tick is cheap when idle.
const INTERVAL_MS = 2000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** One workspace's share of the worker: its database, WhatsApp (SendWia) and mailbox. */
type Runner = { slug: string; db: Db; ctx: WorkerContext; whatsapp: SendwiaLink; replies: ReplyLinks; serverKeys: ServerKeys; emailKey: string; aiKey: string; placesKey: string }

/** Searches fail with a clear message until the customer saves a Google key in Pengaturan. */
const noPlaces: PlacesClient = {
  async textSearch() {
    throw new Error('API key Google belum diisi. Buka Pengaturan → Kunci API, isi API key Google Places, lalu jalankan pencarian lagi.')
  },
}

async function main() {
  // Shared by every workspace: city lists, website reading and the one Telegram bot.
  // WhatsApp, Google Maps and the AI use each workspace's own keys (see refreshKeys).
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
      runners.set(slug, {
        slug,
        db,
        ctx: { db, ...shared, places: noPlaces, background: new Map() },
        whatsapp: new SendwiaLink(db, slug),
        replies: new ReplyLinks(db, workspaceLinkDir(slug)),
        // WhatsApp keys set on the server, if this workspace has any of its own there.
        serverKeys: new ServerKeys(db, slug),
        emailKey: '',
        aiKey: '',
        placesKey: '',
      })
      console.log(`Workspace ${slug} started`)
    }
  }

  // The mailbox can be connected or changed from the Email AI page at any time.
  function refreshEmail(runner: Runner) {
    // An SMTP mailbox from the environment belongs to the main workspace.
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

  // Baileys has background work of its own; a failure there must not stop every workspace.
  process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err))

  let stopping = false
  const shutdown = () => {
    if (stopping) return
    stopping = true
    console.log('Stopping worker...')
    for (const runner of runners.values()) runner.replies.close()
    // Requests to WhatsApp or the AI may still be running, so exit explicitly.
    setTimeout(() => process.exit(0), 2000)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)

  console.log('LeadMap-AI worker started')
  if (shared.telegram) console.log('Telegram monitoring configured')
  for (const { workspace } of businesses()) {
    if (!listWorkspaces().includes(workspace)) console.error(`BUSINESS_KEYS: no login "${workspace}" yet. Add it in Pengaturan > Akun; it connects by itself.`)
  }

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
        runner.serverKeys.sync()
        if (!runner.serverKeys.busy) runner.whatsapp.sync()
        runner.replies.sync()
        // Openers through SendWia, replies through the linked device where there is one.
        const official = runner.whatsapp.client()
        runner.ctx.wa = official && runner.replies.wrap(official)
        runner.ctx.holdOpeners = runner.serverKeys.holdOpeners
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
