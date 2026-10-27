import { NextResponse } from 'next/server'
import { z } from 'zod'
import { setConversationMode } from '@/lib/conversations/repo'
import { getDb } from '@/lib/db/client'

const modeSchema = z.object({
  mode: z.enum(['ai', 'human']),
})

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await req.json().catch(() => null)
  const parsed = modeSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Mode tidak valid' }, { status: 400 })
  }
  setConversationMode((await getDb()), Number(id), parsed.data.mode)
  return NextResponse.json({ ok: true })
}