import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { startAiOutreach } from '@/lib/outreach/start'
import { updateSettings } from '@/lib/settings/repo'

const schema = z.object({
  leadIds: z.array(z.number().int().positive()).min(1, 'Pilih minimal satu lead').max(1000),
  instructions: z.string().trim().min(20, 'Tulis arahan untuk AI dulu (siapa kamu, apa yang ditawarkan, tujuan chat)').max(5000),
})

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }, { status: 400 })
  }
  const db = getDb()
  // Remember the latest brief so the Inbox can prefill it next time.
  updateSettings(db, { aiInstructions: parsed.data.instructions })
  return NextResponse.json(startAiOutreach(db, parsed.data.leadIds, parsed.data.instructions), { status: 201 })
}
