import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { loadCities } from '@/lib/places/cities'
import { parseSearchInput } from '@/lib/searches/input'
import { createSearch } from '@/lib/searches/run'

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const parsed = parseSearchInput(body, (country) => loadCities(country))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const id = createSearch((await getDb()), parsed.value)
  return NextResponse.json({ id }, { status: 201 })
}