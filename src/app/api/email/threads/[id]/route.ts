import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { deleteEmailThread, getEmailThreadDetail } from '@/lib/email/repo'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const detail = getEmailThreadDetail((await getDb()), Number(id))
  if (!detail) return NextResponse.json({ error: 'Email tidak ditemukan' }, { status: 404 })
  return NextResponse.json(detail)
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!deleteEmailThread((await getDb()), Number(id))) {
    return NextResponse.json({ error: 'Email tidak ditemukan' }, { status: 404 })
  }
  return NextResponse.json({ ok: true })
}
