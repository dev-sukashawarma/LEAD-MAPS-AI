import { NextResponse } from 'next/server'
import { explainAiError, listAiModels } from '@/lib/ai/probe'
import { getDb } from '@/lib/db/client'
import { draftAiConfig, draftSchema } from '../shared'

/** Models the key in the form (or the saved key) can use, for the model picker. */
export async function POST(req: Request) {
  const parsed = draftSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Data tidak valid' }, { status: 400 })
  const config = draftAiConfig(await getDb(), { ...parsed.data, aiModel: parsed.data.aiModel || 'x' })
  if ('error' in config) return NextResponse.json({ error: config.error }, { status: 400 })
  try {
    return NextResponse.json({ models: await listAiModels(config) })
  } catch (err) {
    return NextResponse.json({ error: explainAiError(err instanceof Error ? err.message : String(err)) }, { status: 502 })
  }
}
