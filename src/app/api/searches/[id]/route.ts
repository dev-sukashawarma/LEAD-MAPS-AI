import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { getSearchWithResults } from '@/lib/searches/run'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const data = getSearchWithResults((await getDb()), Number(id))
  if (!data) return NextResponse.json({ error: 'Pencarian tidak ditemukan' }, { status: 404 })
  return NextResponse.json(data)
}