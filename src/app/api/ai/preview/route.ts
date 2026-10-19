import { eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { leads } from '@/lib/db/schema'
import { getAiResponder } from '@/lib/services'

const schema = z.object({
  leadId: z.number().int().positive(),
  productInfo: z.string().max(10_000),
  aiInstructions: z.string().max(5_000),
})

/** Writes a sample opener with the given (possibly unsaved) brief. Nothing is sent. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Pilih lead contoh dulu' }, { status: 400 })
  const lead = getDb().select().from(leads).where(eq(leads.id, parsed.data.leadId)).get()
  if (!lead) return NextResponse.json({ error: 'Lead tidak ditemukan' }, { status: 404 })

  const ai = getAiResponder()
  if (!ai.writeOpener) return NextResponse.json({ error: 'AI belum dikonfigurasi' }, { status: 503 })
  try {
    const message = await ai.writeOpener({
      leadName: lead.name,
      category: lead.category,
      city: lead.city,
      country: lead.country,
      kind: lead.kind,
      productInfo: parsed.data.productInfo,
      instructions: parsed.data.aiInstructions,
    })
    return NextResponse.json({ message })
  } catch (err) {
    return NextResponse.json({ error: `AI gagal: ${err instanceof Error ? err.message : String(err)}` }, { status: 502 })
  }
}
