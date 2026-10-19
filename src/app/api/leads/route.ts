import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { listLeads, saveLeads } from '@/lib/leads/repo'

const saveSchema = z.object({
  searchId: z.number().int().positive(),
  placeIds: z.array(z.string().min(1)).min(1).max(500),
})

export function GET() {
  return NextResponse.json(listLeads(getDb()))
}

export async function POST(req: Request) {
  const parsed = saveSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Pilih minimal satu lead' }, { status: 400 })
  }
  return NextResponse.json(saveLeads(getDb(), parsed.data.searchId, parsed.data.placeIds))
}