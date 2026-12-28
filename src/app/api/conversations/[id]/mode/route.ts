import { NextResponse } from 'next/server'
import { z } from 'zod'
import { steerChatgercep } from '@/lib/chatgercep/handoff'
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
  const db = await getDb()
  const { mode } = parsed.data
  // First at ChatGercep: a chat that only looks taken over would be answered twice.
  const problem = await steerChatgercep(db, Number(id), mode)
  if (problem) {
    const what = mode === 'human' ? 'Chat belum diambil alih, ChatGercep tidak bisa dijeda' : 'Chat belum diserahkan ke ChatGercep'
    return NextResponse.json({ error: `${what}: ${problem}` }, { status: 502 })
  }
  setConversationMode(db, Number(id), mode)
  return NextResponse.json({ ok: true })
}
