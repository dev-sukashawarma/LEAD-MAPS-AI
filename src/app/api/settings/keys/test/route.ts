import { NextResponse } from 'next/server'
import { openSecret, resolvePlacesKey } from '@/lib/ai/config'
import { testAiConnection, testPlacesKey } from '@/lib/ai/probe'
import { getDb } from '@/lib/db/client'
import { getSettings } from '@/lib/settings/repo'
import { draftAiConfig, draftSchema } from '../shared'

/** Tries the AI or Google key from the form (or the saved one) without saving anything. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { target?: string } | null
  const parsed = draftSchema.safeParse(body)
  if (!parsed.success || !body) return NextResponse.json({ ok: false, error: 'Data tidak valid' }, { status: 400 })
  const db = await getDb()

  if (body.target === 'google') {
    const key = parsed.data.googlePlacesApiKey || openSecret(getSettings(db).googlePlacesApiKeyEnc) || resolvePlacesKey(db)
    if (!key) return NextResponse.json({ ok: false, error: 'Isi API key Google dulu.' })
    return NextResponse.json(await testPlacesKey(key))
  }

  const config = draftAiConfig(db, parsed.data)
  if ('error' in config) return NextResponse.json({ ok: false, error: config.error })
  return NextResponse.json(await testAiConnection(config))
}
