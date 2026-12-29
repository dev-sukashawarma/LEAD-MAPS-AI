import { NextResponse } from 'next/server'
import { resolvePlacesKey } from '@/lib/ai/config'
import { getDb } from '@/lib/db/client'
import { getOutlet } from '@/lib/outlets/repo'
import { loadCities } from '@/lib/places/cities'
import { parseSearchInput } from '@/lib/searches/input'
import { createSearch } from '@/lib/searches/run'

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const db = await getDb()
  const parsed = parseSearchInput(body, (country) => loadCities(country), (id) => getOutlet(db, id))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  if (!resolvePlacesKey(db)) {
    return NextResponse.json(
      { error: 'API key Google belum diisi. Buka Pengaturan → Kunci API, isi API key Google Places, lalu cari lagi.' },
      { status: 400 },
    )
  }
  const id = createSearch(db, parsed.value)
  return NextResponse.json({ id }, { status: 201 })
}