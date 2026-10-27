import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { deleteLeads, listLeads, saveLeads, type LeadKindFilter } from '@/lib/leads/repo'

const saveSchema = z.object({
  searchId: z.number().int().positive(),
  placeIds: z.array(z.string().min(1)).min(1).max(500),
})

export async function GET() {
  return NextResponse.json(listLeads(await getDb()))
}

export async function POST(req: Request) {
  const parsed = saveSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Pilih minimal satu lead' }, { status: 400 })
  }
  return NextResponse.json(saveLeads((await getDb()), parsed.data.searchId, parsed.data.placeIds))
}
const KINDS: LeadKindFilter[] = ['all', 'business', 'investor']

/** Deletes the leads shown for a tab and search, e.g. DELETE /api/leads?kind=investor&q=jakarta. */
export async function DELETE(req: Request) {
  const params = new URL(req.url).searchParams
  const kind = KINDS.find((k) => k === params.get('kind')) ?? 'all'
  const q = (params.get('q') ?? '').trim().slice(0, 100)
  return NextResponse.json({ deleted: deleteLeads((await getDb()), kind, q || undefined) })
}
