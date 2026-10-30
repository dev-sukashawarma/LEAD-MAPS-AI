import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { startAiOutreach } from '@/lib/outreach/start'
import { updateSettings } from '@/lib/settings/repo'
import { connectedAccounts, getWaAccount } from '@/lib/wa-accounts/repo'

const schema = z.object({
  leadIds: z.array(z.number().int().positive()).min(1, 'Pilih minimal satu lead').max(10_000),
  instructions: z.string().trim().min(20, 'Tulis arahan untuk AI dulu (siapa kamu, apa yang ditawarkan, tujuan chat)').max(5000),
  /** Number that sends the first messages, "all" for every connected number in turn; empty means the first connected one. */
  waAccountId: z.union([z.number().int().positive(), z.literal('all')]).nullable().optional(),
  images: z.array(z.string()).optional(),
})

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }, { status: 400 })
  }
  const db = await getDb()
  const choice = parsed.data.waAccountId ?? null
  let senders: number | number[] | null = null
  if (choice === 'all') {
    senders = connectedAccounts(db).map((a) => a.id)
    if (senders.length === 0) return NextResponse.json({ error: 'Belum ada nomor WhatsApp yang terhubung' }, { status: 400 })
  } else if (choice !== null) {
    if (getWaAccount(db, choice)?.status !== 'connected') {
      return NextResponse.json({ error: 'Nomor WhatsApp yang dipilih belum terhubung' }, { status: 400 })
    }
    senders = choice
  }
  // Remember the latest brief so the Inbox can prefill it next time.
  updateSettings(db, { aiInstructions: parsed.data.instructions })
  return NextResponse.json(startAiOutreach(db, parsed.data.leadIds, parsed.data.instructions, new Date(), senders, parsed.data.images), { status: 201 })
}
