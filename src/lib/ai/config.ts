import type { Db } from '@/lib/db/client'
import { decryptSecret } from '@/lib/email/secret'
import { getAuthConfig } from '@/lib/auth/session'
import { getSettings } from '@/lib/settings/repo'

/**
 * AI providers the customer can plug their own key into. Every one of them speaks the
 * OpenAI chat-completions format, so one client serves them all.
 */
export const AI_PROVIDERS = {
  openai: { label: 'OpenAI (ChatGPT)', baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini', keyUrl: 'https://platform.openai.com/api-keys' },
  gemini: {
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  anthropic: { label: 'Claude (Anthropic)', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5-5', keyUrl: 'https://console.anthropic.com/settings/keys' },
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-5.4-mini', keyUrl: 'https://openrouter.ai/keys' },
  deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', keyUrl: 'https://platform.deepseek.com/api_keys' },
  custom: { label: 'Lainnya (OpenAI-compatible)', baseUrl: '', model: '', keyUrl: '' },
} as const

export type AiProvider = keyof typeof AI_PROVIDERS

export const AI_PROVIDER_IDS = Object.keys(AI_PROVIDERS) as AiProvider[]

export type AiConfig = {
  provider: AiProvider
  baseUrl: string
  apiKey?: string
  model: string
  /** Where the config came from: the customer's own key in Pengaturan, or the server environment. */
  source: 'settings' | 'env'
}

/** Secret used to seal keys in the database; the same one the email password uses. */
export function sealSecret(): string | null {
  // The desktop app passes DATA_SECRET, which stays the same when the owner changes the password.
  return process.env.DATA_SECRET || getAuthConfig()?.secret || null
}

export function openSecret(sealed: string | null | undefined): string | null {
  const secret = sealSecret()
  if (!sealed || !secret) return null
  try {
    return decryptSecret(sealed, secret)
  } catch {
    return null
  }
}

/**
 * The AI this workspace uses: the key the customer saved in Pengaturan, otherwise the server
 * environment (AI_BASE_URL / AI_API_KEY / AI_MODEL). Null when neither is set.
 */
export function resolveAiConfig(db: Db, env: Record<string, string | undefined> = process.env): AiConfig | null {
  const s = getSettings(db)
  const apiKey = openSecret(s.aiApiKeyEnc)
  const provider = (s.aiProvider && s.aiProvider in AI_PROVIDERS ? s.aiProvider : 'openai') as AiProvider
  if (apiKey || (provider === 'custom' && s.aiBaseUrl)) {
    const preset = AI_PROVIDERS[provider]
    const baseUrl = (provider === 'custom' ? s.aiBaseUrl : preset.baseUrl) || preset.baseUrl
    const model = s.aiModel?.trim() || preset.model
    if (baseUrl && model) return { provider, baseUrl, apiKey: apiKey ?? undefined, model, source: 'settings' }
  }
  if (env.AI_BASE_URL || env.AI_API_KEY) {
    return {
      provider: 'custom',
      baseUrl: env.AI_BASE_URL || 'http://localhost:20128/v1',
      apiKey: env.AI_API_KEY || undefined,
      model: env.AI_MODEL || 'cc/claude-opus-4-6',
      source: 'env',
    }
  }
  return null
}

/** Changes whenever the effective AI config does, so a cached client can be rebuilt. */
export function aiConfigKey(config: AiConfig | null): string {
  return config ? [config.provider, config.baseUrl, config.model, config.apiKey ?? ''].join('|') : ''
}

/** The Google Places key: the customer's own from Pengaturan, otherwise GOOGLE_PLACES_API_KEY. */
export function resolvePlacesKey(db: Db, env: Record<string, string | undefined> = process.env): string {
  return openSecret(getSettings(db).googlePlacesApiKeyEnc) || env.GOOGLE_PLACES_API_KEY || ''
}

/** "sk-…a1b2": enough to recognise a key without showing it. */
export function maskKey(key: string | null | undefined): string | null {
  if (!key) return null
  return key.length <= 8 ? '••••' : `${key.slice(0, 3)}…${key.slice(-4)}`
}
