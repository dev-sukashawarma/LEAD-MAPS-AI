import { NextResponse } from 'next/server'
import { getConversationDetail } from '@/lib/conversations/repo'
import { getDb } from '@/lib/db/client'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const detail = getConversationDetail(getDb(), Number(id))
  if (!detail) {
    return NextResponse.json({ error: 'Percakapan tidak ditemukan' }, { status: 404 })
  }
  return NextResponse.json(detail)
}