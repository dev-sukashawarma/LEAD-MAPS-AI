import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { startOutreach } from '@/lib/outreach/start'
import { inArray } from 'drizzle-orm'
import { leads } from '@/lib/db/schema'
import { getSendwiaApi, isTestLead, isTestMode } from '@/lib/sendwia/config'
import { chosenSenders } from '@/lib/sendwia/senders'
import { templatesForSenders } from '@/lib/sendwia/templates'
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
  const api = getSendwiaApi(db)
  const senders = chosenSenders(db, parsed.data.waAccountId ?? null)
  if (!api || senders.length === 0) return NextResponse.json({ error: 'Nomor WhatsApp yang dipilih belum terhubung' }, { status: 400 })

  // A test key delivers nothing, yet each lead can get only one opener: do not use up real leads.
  if (isTestMode(db)) {
    const chosen = db.select({ placeId: leads.placeId }).from(leads).where(inArray(leads.id, leadIds.slice(0, 500))).all()
    if (leadIds.length > 500 || !chosen.every(isTestLead)) {
      return NextResponse.json({ error: 'API key SendWia masih Mode Uji: pesan tidak benar-benar terkirim. Pakai "Tes ke nomor sendiri", atau ganti ke kunci Mode Live.' }, { status: 400 })
    }
  }

  // Read again from SendWia: the text and approval must be what Meta has now, not what the page showed.
  let template
  try {
    template = (await templatesForSenders(api, senders.map((s) => s.providerId))).find((t) => t.id === templateId)
  } catch (err) {
    console.error('Checking the SendWia template failed:', err)
    return NextResponse.json({ error: 'Template tidak bisa dicek ke SendWia. Coba lagi sebentar.' }, { status: 502 })
  }
  if (!template) return NextResponse.json({ error: 'Template ini tidak tersedia atau belum disetujui Meta untuk nomor yang dipilih' }, { status: 400 })
  if (template.unsupported) return NextResponse.json({ error: template.unsupported }, { status: 400 })
  if (variables.length !== template.keys.length) return NextResponse.json({ error: 'Isi semua variabel template' }, { status: 400 })

  // Remember the latest brief so the Inbox can prefill it next time.
  updateSettings(db, { aiInstructions: instructions })
  const { id, name, language, body, keys } = template
  return NextResponse.json(
    startOutreach(db, { leadIds, template: { id, name, language, body, keys }, variables, instructions, waAccountIds: senders.map((s) => s.id), images }),
    { status: 201 },
  )
}
