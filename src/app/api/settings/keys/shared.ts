import { z } from 'zod'
import { AI_PROVIDER_IDS, AI_PROVIDERS, openSecret, type AiConfig, type AiProvider } from '@/lib/ai/config'
import type { Db } from '@/lib/db/client'
import { getSettings } from '@/lib/settings/repo'

/** Unsaved values from the Kunci API form; a blank key means "use the saved one". */
export const draftSchema = z
  .object({
    aiProvider: z.enum(AI_PROVIDER_IDS as [AiProvider, ...AiProvider[]]),
    aiBaseUrl: z.string().trim().max(500),
    aiModel: z.string().trim().max(200),
    aiApiKey: z.string().trim().max(500),
    googlePlacesApiKey: z.string().trim().max(500),
  })
  .partial()

export type Draft = z.infer<typeof draftSchema>

/** The AI config the form describes, filling blanks from what is saved. */
export function draftAiConfig(db: Db, draft: Draft): AiConfig | { error: string } {
  const s = getSettings(db)
  const provider = (draft.aiProvider ?? s.aiProvider ?? 'openai') as AiProvider
  const preset = AI_PROVIDERS[provider] ?? AI_PROVIDERS.custom
  const baseUrl = provider === 'custom' ? draft.aiBaseUrl || s.aiBaseUrl || '' : preset.baseUrl
  const apiKey = draft.aiApiKey || openSecret(s.aiApiKeyEnc) || undefined
  const model = draft.aiModel || s.aiModel || preset.model
  if (!baseUrl) return { error: 'Isi alamat endpoint AI (base URL).' }
  if (!/^https?:\/\//.test(baseUrl)) return { error: 'Alamat endpoint harus diawali http:// atau https://' }
  if (!apiKey && provider !== 'custom') return { error: 'Isi API key AI dulu.' }
  if (!model) return { error: 'Isi nama model AI.' }
  return { provider, baseUrl, apiKey, model, source: 'settings' }
}
