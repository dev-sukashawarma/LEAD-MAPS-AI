import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { deleteLead } from '@/lib/leads/repo'

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Lead tidak valid' }, { status: 400 })
  if (!deleteLead((await getDb()), id)) return NextResponse.json({ error: 'Lead tidak ditemukan' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
