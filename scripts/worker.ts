import path from 'node:path'
import { getDb } from '@/lib/db/client'
import { defaultEnrichDeps } from '@/lib/enrich/website'
import { loadCities } from '@/lib/places/cities'
import { createPlacesClient } from '@/lib/places/client'
import { getAiResponder, getWhatsAppClient } from '@/lib/services'
import { updateSettings } from '@/lib/settings/repo'
import { emailConfigKey, resolveEmailConfig } from '@/lib/email/config'
import { createImapInbox } from '@/lib/email/inbox'
import { createSmtpSender } from '@/lib/email/sender'
import { createTelegramClient } from '@/lib/telegram/client'
import { LinkedWhatsApp } from '@/worker/linked-whatsapp'
import { tick, type WorkerContext } from '@/worker/tick'

// Short cycle so lead replies are picked up quickly; each tick is cheap when idle.
const INTERVAL_MS = 2000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const placesKey = process.env.GOOGLE_PLACES_API_KEY || ''
  const hasCloudWa = Boolean(process.env.WA_PHONE_NUMBER_ID && process.env.WA_ACCESS_TOKEN)
  const cloudWa = hasCloudWa ? getWhatsAppClient() : undefined
  const db = getDb()

  const ctx: WorkerContext = {
    db,
    places: createPlacesClient({ apiKey: placesKey }),
    loadCities: (country) => loadCities(country),
    wa: cloudWa,
    ai: getAiResponder(),
    enrich: defaultEnrichDeps,
    telegram: process.env.TELEGRAM_BOT_TOKEN ? createTelegramClient(process.env.TELEGRAM_BOT_TOKEN) : undefined,
    appUrl: process.env.APP_URL || undefined,
  }

  // WhatsApp account linked by QR from the Inbox; preferred over the Cloud API when connected.
  // In Docker this points into the persistent volume, next to the database.
  const sessionDir = process.env.WA_SESSION_DIR || path.join(process.cwd(), 'data', 'wa-session')
  const linked = new LinkedWhatsApp(db, sessionDir)
  if (linked.hasSession()) {
    await linked.start().catch((err) => console.error('Linked WhatsApp start failed:', err))
  } else {
    updateSettings(db, { waLinkStatus: 'disconnected', waLinkQr: null, waLinkPhone: null })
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
  if (ctx.telegram) console.log('Telegram monitoring configured')
  // The mailbox can be connected or changed from the Email AI page at any time.
  let emailKey = ''
  const refreshEmail = () => {
    const config = resolveEmailConfig(db)
    const key = emailConfigKey(config)
    if (key === emailKey) return
    emailKey = key
    ctx.email = config ? { sender: createSmtpSender(config), inbox: createImapInbox(config.imap) } : undefined
    console.log(config ? `Email AI connected as ${config.from}` : 'Email AI not connected')
  }

  while (!stopping) {
    try {
      refreshEmail()
      await linked.handleCommands()
      ctx.wa = linked.isConnected() ? linked : cloudWa
      await tick(ctx)
    } catch (err) {
      console.error('Worker tick failed:', err)
    }
    await sleep(INTERVAL_MS)
  }
}

main()
