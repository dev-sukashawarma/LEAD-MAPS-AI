import { aiConfigKey, resolveAiConfig, resolvePlacesKey } from '@/lib/ai/config'
import { createRouterResponder, type AiResponder } from '@/lib/ai/responder'
import type { Db } from '@/lib/db/client'
import { emailConfigKey, resolveEmailConfig } from '@/lib/email/config'
import { createSmtpSender, type EmailSender } from '@/lib/email/sender'
import { createPlacesClient } from '@/lib/places/client'
import type { PlacesClient } from '@/lib/places/types'
import { createWhatsAppClient, type WhatsAppClient } from '@/lib/whatsapp/client'

let cachedWa: WhatsAppClient | null = null

export function getWhatsAppClient(): WhatsAppClient {
  if (cachedWa) return cachedWa
  const phoneNumberId = process.env.WA_PHONE_NUMBER_ID ?? ''
  const accessToken = process.env.WA_ACCESS_TOKEN ?? ''
  const graphVersion = process.env.WA_GRAPH_VERSION ?? 'v23.0'

  cachedWa = createWhatsAppClient({
    phoneNumberId,
    accessToken,
    graphVersion,
  })
  return cachedWa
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
