import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { setEmailThreadMode } from '@/lib/email/repo'

const modeSchema = z.object({ mode: z.enum(['ai', 'human']) })

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const parsed = modeSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Mode tidak valid' }, { status: 400 })
  setEmailThreadMode((await getDb()), Number(id), parsed.data.mode)
  return NextResponse.json({ ok: true })
}
