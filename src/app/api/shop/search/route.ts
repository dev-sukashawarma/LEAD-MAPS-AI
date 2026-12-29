import { inArray } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { resolvePlacesKey } from '@/lib/ai/config'
import { refuseShop } from '@/lib/auth/shop'
import { leads } from '@/lib/db/schema'
import { saveLeads } from '@/lib/leads/repo'
import { normalizePhone } from '@/lib/phone/normalize'
import { autoRadius, countryCoverageKm, loadCities } from '@/lib/places/cities'
import { loadKecamatan } from '@/lib/places/kecamatan'
import { parseSearchInput } from '@/lib/searches/input'
import { createSearch, getSearchWithResults } from '@/lib/searches/run'
import { MAIN_WORKSPACE, workspaceDb } from '@/lib/workspaces'

export const dynamic = 'force-dynamic'

const COUNTRY = 'ID'

/** `?id=` is one search with the places WhatsApp can reach, `?city=` the kecamatan of a city; without either, the cities. */
export function GET(req: Request) {
  const refused = refuseShop(req)
  if (refused) return refused
  const params = new URL(req.url).searchParams
  const city = params.get('city')
  if (city !== null) return NextResponse.json({ districts: loadKecamatan(COUNTRY, city) })
  const id = params.get('id')
  if (id === null) {
    const cities = loadCities(COUNTRY)
    return NextResponse.json({ cities: cities.map((c) => c.name), radiusKm: cities.map((c) => autoRadius(c.population) / 1000), coverageKm: countryCoverageKm(cities) })
  }

  const db = workspaceDb(MAIN_WORKSPACE)
  const data = /^[1-9]\d{0,11}$/.test(id) ? getSearchWithResults(db, Number(id)) : null
  if (!data || data.search.kind !== 'business') return NextResponse.json({ error: 'Pencarian tidak ditemukan' }, { status: 404 })
  const { search, results } = data
  const reachable = results.filter((r) => r.phoneRaw && normalizePhone(r.phoneRaw, search.country).type === 'mobile')
  const known = new Set(
    reachable.length > 0 ? db.select({ placeId: leads.placeId }).from(leads).where(inArray(leads.placeId, reachable.map((r) => r.placeId))).all().map((r) => r.placeId) : [],
  )
  let error: string | null = null
  if (search.status === 'failed') {
    try {
      error = (JSON.parse(search.error ?? '') as { title?: string }).title ?? null
    } catch {}
    error ??= 'Pencarian gagal. Coba lagi.'
  }
  return NextResponse.json({
    id: search.id,
    done: search.status === 'done' || search.status === 'failed',
    error,
    found: results.length,
    known: known.size,
    places: reachable.filter((r) => !known.has(r.placeId)).map((r) => ({ placeId: r.placeId, name: r.name, category: r.category, city: r.city, district: r.district, rating: r.rating, ratingCount: r.ratingCount })),
  })
}

const command = z.union([
  // City, kecamatan, radius and size are checked by parseSearchInput, as for Cari Lead; no city searches the whole country.
  z
    .object({ keyword: z.string().trim().min(2).max(300), city: z.string().max(120).nullish(), district: z.string().max(80).nullish(), radiusKm: z.number().nullish(), maxResults: z.number() })
    .strict(),
  z.object({ searchId: z.number().int().positive(), placeIds: z.array(z.string().min(1).max(300)).min(1).max(500) }).strict(),
])

/** Starts a Google Maps search, or saves places of one as leads. */
export async function POST(req: Request) {
  const refused = refuseShop(req)
  if (refused) return refused
  const parsed = command.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Isi jenis usahanya dulu' }, { status: 400 })
  const db = workspaceDb(MAIN_WORKSPACE)
  if ('searchId' in parsed.data) return NextResponse.json(saveLeads(db, parsed.data.searchId, parsed.data.placeIds))

  const input = parseSearchInput({ kind: 'business', country: COUNTRY, ...parsed.data }, (country) => loadCities(country))
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 })
  if (!resolvePlacesKey(db)) return NextResponse.json({ error: 'API key Google di Leads Maps AI belum diisi.' }, { status: 400 })
  return NextResponse.json({ id: createSearch(db, input.value) }, { status: 201 })
}
