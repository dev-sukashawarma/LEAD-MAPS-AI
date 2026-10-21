import { createRouterResponder, type AiResponder } from '@/lib/ai/responder'
import { emailConfigFromEnv } from '@/lib/email/config'
import { createSmtpSender, type EmailSender } from '@/lib/email/sender'
import { createWhatsAppClient, type WhatsAppClient } from '@/lib/whatsapp/client'

let cachedWa: WhatsAppClient | null = null
let cachedAi: AiResponder | null = null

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

export function getAiResponder(): AiResponder {
  if (cachedAi) return cachedAi
  const baseUrl = process.env.AI_BASE_URL || 'http://localhost:20128/v1'
  const apiKey = process.env.AI_API_KEY || undefined
  const model = process.env.AI_MODEL || 'cc/claude-opus-4-6'

  cachedAi = createRouterResponder({
    baseUrl,
    apiKey,
    model,
  })
  return cachedAi
}

let cachedEmail: EmailSender | null | undefined

/** SMTP sender for Email AI, or null until the SMTP_/IMAP_ variables are set. */
export function getEmailSender(): EmailSender | null {
  if (cachedEmail !== undefined) return cachedEmail
  const config = emailConfigFromEnv()
  cachedEmail = config ? createSmtpSender(config) : null
  return cachedEmail
}