import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { getOutreachStatus } from '@/lib/outreach/queue'
import { updateSettings } from '@/lib/settings/repo'

const schema = z.object({ paused: z.boolean() })

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Input tidak valid' }, { status: 400 })
  const db = await getDb()
  updateSettings(db, { globalPause: parsed.data.paused, pauseReason: parsed.data.paused ? 'Dijeda dari WhatsApp AI' : null })
  return NextResponse.json(getOutreachStatus(db))
}
