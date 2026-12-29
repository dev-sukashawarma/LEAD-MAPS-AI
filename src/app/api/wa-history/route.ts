import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { chatHistory, chatMessages } from '@/lib/conversations/history'
import { MAIN_WORKSPACE, workspaceDb } from '@/lib/workspaces'

export const dynamic = 'force-dynamic'

const MIN_KEY = 24
const hash = (text: string) => createHash('sha256').update(text).digest()

const query = z.object({
  id: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  filter: z.enum(['all', 'replied']).default('all'),
})

/**
 * WhatsApp chats of the main workspace for the shop's dashboard, server to server and read-only.
 * `Authorization: Bearer <WA_HISTORY_KEY>`; without that key on the server the route does not exist.
 */
export function GET(req: Request) {
  const key = process.env.WA_HISTORY_KEY?.trim() ?? ''
  if (key.length < MIN_KEY) return NextResponse.json({ error: 'Tidak ditemukan' }, { status: 404 })
  const given = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? ''
  if (!timingSafeEqual(hash(given), hash(key))) return NextResponse.json({ error: 'Kunci ditolak' }, { status: 401 })

  const parsed = query.safeParse(Object.fromEntries(new URL(req.url).searchParams))
  if (!parsed.success) return NextResponse.json({ error: 'Permintaan tidak valid' }, { status: 400 })
  const { id, ...list } = parsed.data
  const db = workspaceDb(MAIN_WORKSPACE)
  if (id === undefined) return NextResponse.json(chatHistory(db, list))
  const chat = chatMessages(db, id)
  return chat ? NextResponse.json(chat) : NextResponse.json({ error: 'Chat tidak ditemukan' }, { status: 404 })
}
