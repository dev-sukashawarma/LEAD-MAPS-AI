import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { getLeadAbout } from '@/lib/leads/about'
import { getAiResponder } from '@/lib/services'

/** Short "Tentang" note for a lead; written by the AI on first request and then cached. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const result = await getLeadAbout((await getDb()), Number(id), getAiResponder())
  if (!result) return NextResponse.json({ error: 'Lead tidak ditemukan' }, { status: 404 })
  return NextResponse.json(result)
}
