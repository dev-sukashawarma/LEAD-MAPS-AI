import { aiConfigKey, resolveAiConfig, resolvePlacesKey } from '@/lib/ai/config'
import { createRouterResponder, type AiResponder } from '@/lib/ai/responder'
import type { Db } from '@/lib/db/client'
import { emailConfigKey, resolveEmailConfig } from '@/lib/email/config'
import { createSmtpSender, type EmailSender } from '@/lib/email/sender'
import { createPlacesClient } from '@/lib/places/client'
import type { PlacesClient } from '@/lib/places/types'
import type { SendwiaApi } from '@/lib/sendwia/api'
import { SendwiaWhatsApp } from '@/lib/sendwia/client'
import { getSendwiaApi } from '@/lib/sendwia/config'
import type { WhatsAppClient } from '@/lib/whatsapp/client'

const waCache = new WeakMap<Db, { api: SendwiaApi; client: WhatsAppClient }>()

/** WhatsApp of a workspace through its own SendWia key; null until one is saved. */
export function getWhatsAppClient(db: Db): WhatsAppClient | null {
  const api = getSendwiaApi(db)
  if (!api) return null
  let cached = waCache.get(db)
  if (cached?.api !== api) {
    cached = { api, client: new SendwiaWhatsApp(db, api) }
    waCache.set(db, cached)
  }
  return cached.client
}

const aiCache = new Map<string, AiResponder>()

/**
 * The AI of a workspace (the customer's own key from Pengaturan, else the server env), or
 * null when no AI is set up yet. Rebuilt whenever the key, provider or model changes.
 */
export function getAiResponder(db: Db): AiResponder | null {
  const config = resolveAiConfig(db)
  if (!config) return null
  const key = aiConfigKey(config)
  let ai = aiCache.get(key)
  if (!ai) {
    ai = createRouterResponder(config)
    aiCache.set(key, ai)
  }
  return ai
}

const placesCache = new Map<string, PlacesClient>()

/** Google Places client for a workspace's key; null when no key is set. */
export function getPlacesClient(db: Db): PlacesClient | null {
  const apiKey = resolvePlacesKey(db)
  if (!apiKey) return null
  let client = placesCache.get(apiKey)
  if (!client) {
    client = createPlacesClient({ apiKey })
    placesCache.set(apiKey, client)
  }
  return client
}

let cachedEmail: { key: string; sender: EmailSender | null } | null = null

/** SMTP sender for the connected mailbox, or null until one is connected; rebuilt when it changes. */
export function getEmailSender(db: Db): EmailSender | null {
  const config = resolveEmailConfig(db)
  const key = emailConfigKey(config)
  if (cachedEmail?.key !== key) cachedEmail = { key, sender: config ? createSmtpSender(config) : null }
  return cachedEmail.sender
}
