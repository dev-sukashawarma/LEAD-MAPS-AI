import { NextResponse } from 'next/server'
import { z } from 'zod'
import { setCampaignStatus } from '@/lib/campaigns/repo'
import { getDb } from '@/lib/db/client'

const statusSchema = z.object({
  status: z.enum(['running', 'paused']),
})

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await req.json().catch(() => null)
  const parsed = statusSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Status tidak valid' }, { status: 400 })
  }
  setCampaignStatus(getDb(), Number(id), parsed.data.status)
  return NextResponse.json({ ok: true })
}