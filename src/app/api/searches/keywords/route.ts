import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { getOutlet } from '@/lib/outlets/repo'
import { keywordContext } from '@/lib/searches/keyword-context'
import { getAiResponder } from '@/lib/services'
import { getSettings, updateSettings } from '@/lib/settings/repo'

const schema = z.object({
  goal: z.string().trim().max(500).default(''),
  country: z.string().regex(/^[A-Z]{2}$/),
  outletId: z.number().int().positive().nullish(),
  radiusKm: z.number().min(1).max(50).nullish(),
  city: z.string().trim().min(1).max(120).nullish(),
  district: z.string().trim().min(1).max(80).nullish(),
  avoid: z.array(z.string().max(60)).max(40).default([]),
})

/** Search terms the AI suggests for this business and area. Nothing is searched yet. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Permintaan saran kata kunci tidak valid' }, { status: 400 })
  const { goal, outletId, country, ...area } = parsed.data
  const db = await getDb()
  const outlet = outletId ? getOutlet(db, outletId) : undefined
  if (outletId && !outlet) return NextResponse.json({ error: 'Outlet tidak ditemukan. Pilih outlet lain.' }, { status: 404 })

  const context = keywordContext(db, { ...area, goal, outlet, country: outlet?.country ?? country })
  // Without any of these the AI would only guess.
  if (!goal && !context.brief && !outlet) {
    return NextResponse.json({ error: 'Tulis dulu apa yang mau ditawarkan, supaya AI tahu siapa yang cocok.' }, { status: 400 })
  }
  const ai = getAiResponder(db)
  if (!ai?.suggestKeywords) return NextResponse.json({ error: 'AI belum diatur. Isi token AI di Pengaturan → Kunci API.' }, { status: 503 })
  if (goal !== getSettings(db).searchGoal) updateSettings(db, { searchGoal: goal })
  try {
    return NextResponse.json(await ai.suggestKeywords(context))
  } catch (err) {
    console.error('Suggesting keywords failed:', err)
    const slow = err instanceof Error && err.name === 'TimeoutError'
    return NextResponse.json({ error: slow ? 'AI terlalu lama menjawab. Coba lagi sebentar.' : 'AI belum bisa memberi saran. Coba lagi sebentar.' }, { status: 502 })
  }
}
