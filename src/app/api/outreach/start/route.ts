import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { startAiOutreach } from '@/lib/outreach/start'
import { updateSettings } from '@/lib/settings/repo'
import { getWaAccount } from '@/lib/wa-accounts/repo'

const schema = z.object({
  leadIds: z.array(z.number().int().positive()).min(1, 'Pilih minimal satu lead').max(1000),
  instructions: z.string().trim().min(20, 'Tulis arahan untuk AI dulu (siapa kamu, apa yang ditawarkan, tujuan chat)').max(5000),
  /** Number that sends the first messages; empty means the first connected one. */
  waAccountId: z.number().int().positive().nullable().optional(),
})

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }, { status: 400 })
  }
  const db = await getDb()
  const waAccountId = parsed.data.waAccountId ?? null
  if (waAccountId !== null && getWaAccount(db, waAccountId)?.status !== 'connected') {
    return NextResponse.json({ error: 'Nomor WhatsApp yang dipilih belum terhubung' }, { status: 400 })
  }
  // Remember the latest brief so the Inbox can prefill it next time.
  updateSettings(db, { aiInstructions: parsed.data.instructions })
  return NextResponse.json(startAiOutreach(db, parsed.data.leadIds, parsed.data.instructions, new Date(), waAccountId), { status: 201 })
}
