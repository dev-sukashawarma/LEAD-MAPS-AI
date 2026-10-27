import { NextResponse } from 'next/server'
import { deleteConversation, getConversationDetail } from '@/lib/conversations/repo'
import { getDb } from '@/lib/db/client'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const detail = getConversationDetail((await getDb()), Number(id))
  if (!detail) {
    return NextResponse.json({ error: 'Percakapan tidak ditemukan' }, { status: 404 })
  }
  return NextResponse.json(detail)
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!deleteConversation((await getDb()), Number(id))) {
    return NextResponse.json({ error: 'Percakapan tidak ditemukan' }, { status: 404 })
  }
  return NextResponse.json({ ok: true })
}
