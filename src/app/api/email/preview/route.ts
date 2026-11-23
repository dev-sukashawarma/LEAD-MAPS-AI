import { eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { leads } from '@/lib/db/schema'
import { getAiResponder } from '@/lib/services'

const schema = z.object({
  leadId: z.number().int().positive(),
  aiInstructions: z.string().max(5_000),
})

/** Writes a sample first email with the given (possibly unsaved) brief. Nothing is sent. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Pilih lead contoh dulu' }, { status: 400 })
  const db = await getDb()
  const lead = db.select().from(leads).where(eq(leads.id, parsed.data.leadId)).get()
  if (!lead) return NextResponse.json({ error: 'Lead tidak ditemukan' }, { status: 404 })

  const ai = getAiResponder(db)
  if (!ai?.writeEmailOpener) return NextResponse.json({ error: 'AI belum diatur. Isi API key AI di menu Pengaturan → Kunci API.' }, { status: 503 })
  try {
    const { subject, body } = await ai.writeEmailOpener({
      leadName: lead.name,
      category: lead.category,
      city: lead.city,
      country: lead.country,
      kind: lead.kind,
      instructions: parsed.data.aiInstructions,
    })
    return NextResponse.json({ subject, message: body })
  } catch (err) {
    return NextResponse.json({ error: `AI gagal: ${err instanceof Error ? err.message : String(err)}` }, { status: 502 })
  }
}
