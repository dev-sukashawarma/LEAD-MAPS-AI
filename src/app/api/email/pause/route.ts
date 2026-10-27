import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { getEmailQueueStatus } from '@/lib/email/repo'
import { updateSettings } from '@/lib/settings/repo'

const schema = z.object({ paused: z.boolean() })

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Input tidak valid' }, { status: 400 })
  const db = await getDb()
  updateSettings(db, { emailPaused: parsed.data.paused })
  return NextResponse.json(getEmailQueueStatus(db))
}
