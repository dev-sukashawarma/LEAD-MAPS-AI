import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createCampaign, listCampaigns, listEligibleLeads } from '@/lib/campaigns/repo'
import { getDb } from '@/lib/db/client'

const createSchema = z.object({
  name: z.string().trim().min(1, 'Nama kampanye wajib diisi'),
  templateName: z.string().trim().min(1, 'Nama template wajib diisi'),
  templateLang: z.string().trim().min(2, 'Bahasa template wajib diisi'),
  variables: z.array(
    z.union([
      z.object({ field: z.enum(['name', 'city', 'category']) }),
      z.object({ text: z.string() }),
    ]),
  ),
  leadIds: z.array(z.number().int()).min(1, 'Pilih minimal satu lead'),
})

export async function GET() {
  const db = getDb()
  const campaigns = listCampaigns(db)
  const eligibleLeads = listEligibleLeads(db)
  return NextResponse.json({ campaigns, eligibleLeads })
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }, { status: 400 })
  }
  const result = createCampaign(getDb(), parsed.data)
  return NextResponse.json(result, { status: 201 })
}