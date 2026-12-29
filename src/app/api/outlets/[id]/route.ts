import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { deleteOutlet } from '@/lib/outlets/repo'

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!deleteOutlet(await getDb(), Number((await params).id))) return NextResponse.json({ error: 'Outlet tidak ditemukan' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
