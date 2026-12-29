import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { startBatch } from '@/lib/outreach/batch'
import { updateSettings } from '@/lib/settings/repo'

const schema = z.object({
  leadIds: z.array(z.number().int().positive()).min(1, 'Pilih minimal satu lead').max(10_000),
  instructions: z.string().trim().min(20, 'Tulis arahan untuk AI dulu (siapa kamu, apa yang ditawarkan, tujuan chat)').max(5000),
  /** Number that sends the first messages, "all" for every connected number in turn; empty means the first connected one. */
  waAccountId: z.union([z.number().int().positive(), z.literal('all')]).nullable().optional(),
  templateId: z.number({ error: 'Pilih template pesan pembuka dulu' }).int().positive(),
  /** One source per template variable, in order. */
  variables: z
    .array(
      z.union([
        z.object({ field: z.enum(['name', 'city', 'category']) }).strict(),
        z.object({ text: z.string().trim().min(1, 'Isi semua variabel template').max(300) }).strict(),
      ]),
      { error: 'Isi semua variabel template' },
    )
    .max(20),
  images: z.array(z.string()).optional(),
})

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }, { status: 400 })
  }
  const { leadIds, instructions, templateId, variables, images } = parsed.data
  const db = await getDb()
  const result = await startBatch(db, { leadIds, templateId, variables, instructions, images, sender: parsed.data.waAccountId ?? null })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })

  // Remember the latest brief so the Inbox can prefill it next time.
  updateSettings(db, { aiInstructions: instructions })
  return NextResponse.json(result.value, { status: 201 })
}
