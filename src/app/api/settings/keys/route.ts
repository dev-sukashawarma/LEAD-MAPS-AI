import { NextResponse } from 'next/server'
import { AI_PROVIDER_IDS, AI_PROVIDERS, maskKey, openSecret, resolveAiConfig, resolvePlacesKey, sealSecret, type AiProvider } from '@/lib/ai/config'
import { getDb } from '@/lib/db/client'
import { encryptSecret } from '@/lib/email/secret'
import { getSettings, updateSettings, type Settings } from '@/lib/settings/repo'
import { draftSchema } from './shared'

/** What the Kunci API card shows: which keys are set (masked) and where they come from. */
function keysView(settings: Settings, db: Awaited<ReturnType<typeof getDb>>) {
  const aiKey = openSecret(settings.aiApiKeyEnc)
  const placesKey = openSecret(settings.googlePlacesApiKeyEnc)
  const ai = resolveAiConfig(db)
  return {
    ai: {
      provider: (settings.aiProvider ?? 'openai') as AiProvider,
      baseUrl: settings.aiBaseUrl ?? '',
      model: settings.aiModel ?? '',
      keyHint: maskKey(aiKey),
      active: ai ? { source: ai.source, provider: ai.provider, model: ai.model } : null,
    },
    google: {
      keyHint: maskKey(placesKey),
      active: placesKey ? 'settings' : resolvePlacesKey(db) ? 'env' : null,
    },
    providers: AI_PROVIDER_IDS.map((id) => ({ id, ...AI_PROVIDERS[id] })),
  }
}

export async function GET() {
  const db = await getDb()
  return NextResponse.json(keysView(getSettings(db), db))
}

/** Saves the customer's own keys. A blank key keeps the saved one; `null` removes it. */
export async function PUT(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const parsed = draftSchema.safeParse(body)
  if (!parsed.success || !body) return NextResponse.json({ error: 'Data kunci API tidak valid' }, { status: 400 })
  const secret = sealSecret()
  if (!secret) return NextResponse.json({ error: 'Login aplikasi belum diatur, kunci tidak bisa disimpan aman.' }, { status: 500 })

  const db = await getDb()
  const d = parsed.data
  const patch: Partial<Settings> = {}
  if (d.aiProvider !== undefined) patch.aiProvider = d.aiProvider
  if (d.aiBaseUrl !== undefined) patch.aiBaseUrl = d.aiBaseUrl || null
  if (d.aiModel !== undefined) patch.aiModel = d.aiModel || null
  if (d.aiApiKey) patch.aiApiKeyEnc = encryptSecret(d.aiApiKey, secret)
  if (body.aiApiKey === null) patch.aiApiKeyEnc = null
  if (d.googlePlacesApiKey) patch.googlePlacesApiKeyEnc = encryptSecret(d.googlePlacesApiKey, secret)
  if (body.googlePlacesApiKey === null) patch.googlePlacesApiKeyEnc = null
  if (patch.aiProvider === 'custom' && patch.aiBaseUrl && !/^https?:\/\//.test(patch.aiBaseUrl)) {
    return NextResponse.json({ error: 'Alamat endpoint harus diawali http:// atau https://' }, { status: 400 })
  }
  const updated = updateSettings(db, patch)
  return NextResponse.json(keysView(updated, db))
}
