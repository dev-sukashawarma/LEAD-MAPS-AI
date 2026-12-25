import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requestWorkspace } from '@/lib/auth/current-user'
import { getDb } from '@/lib/db/client'
import { SendwiaError } from '@/lib/sendwia/api'
import { getSendwiaApi } from '@/lib/sendwia/config'
import { connectionView, connectSendwia, disconnectSendwia, refreshConnection } from '@/lib/sendwia/connection'

function failure(err: unknown) {
  // A refused key is the user's input; anything else is SendWia being unreachable.
  const status = err instanceof SendwiaError ? (err.status >= 500 ? 502 : 400) : err instanceof TypeError ? 502 : 400
  const text = err instanceof TypeError || (err instanceof Error && err.name === 'TimeoutError') ? 'SendWia tidak bisa dihubungi. Coba lagi sebentar.' : null
  return NextResponse.json({ error: text ?? (err instanceof Error ? err.message : 'Gagal menghubungi SendWia') }, { status })
}

export async function GET() {
  return NextResponse.json(connectionView(await getDb()))
}

const schema = z.object({
  apiKey: z.string().trim().regex(/^swk_[A-Za-z0-9_-]{8,200}$/, 'API key SendWia diawali swk_live_ atau swk_test_'),
})

/** Checks and saves the SendWia API key, then brings in its official numbers. */
export async function PUT(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'API key tidak valid' }, { status: 400 })
  const db = await getDb()
  try {
    await connectSendwia(db, parsed.data.apiKey, (await requestWorkspace())!)
  } catch (err) {
    return failure(err)
  }
  return NextResponse.json(connectionView(db))
}

/** "Muat ulang": numbers added or changed at SendWia show up at once. */
export async function POST() {
  const db = await getDb()
  const api = getSendwiaApi(db)
  if (!api) return NextResponse.json({ error: 'SendWia belum terhubung' }, { status: 400 })
  try {
    await refreshConnection(db, api, (await requestWorkspace())!)
  } catch (err) {
    return failure(err)
  }
  return NextResponse.json(connectionView(db))
}

export async function DELETE() {
  const db = await getDb()
  await disconnectSendwia(db)
  return NextResponse.json(connectionView(db))
}
