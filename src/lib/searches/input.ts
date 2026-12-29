import { z } from 'zod'
import { loadKecamatan } from '@/lib/places/kecamatan'
import type { Outlet } from '@/lib/db/schema'
import type { City } from '@/lib/places/types'
import { INVESTOR_TYPE_IDS, investorQueries } from './investor'

export const MAX_RESULT_OPTIONS = [20, 60, 100, 250, 500] as const
export const RADIUS_KM_OPTIONS = [5, 10, 25, 50] as const

/** Around an outlet. */
export const OUTLET_RADIUS_KM_OPTIONS = [1, 2, 3, 4, 5] as const
const MAX_KEYWORDS = 10

export type CreateSearchInput = {
  kind: 'business' | 'investor'
  keyword: string
  keywords: string[] | null
  country: string
  city: string | null
  /** One kecamatan of the city; null searches the whole city. */
  district: string | null
  radiusM: number | null
  /** Search around this point instead of a city. */
  outlet?: { name: string; lat: number; lng: number }
  maxResults: number
}

const common = {
  country: z
    .string()
    .length(2)
    .transform((s) => s.toUpperCase()),
  city: z.string().trim().min(1).nullish(),
  district: z.string().trim().min(1).max(80).nullish(),
  outletId: z.number().int().positive().nullish(),
  radiusKm: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(10), z.literal(25), z.literal(50)]).nullish(),
  maxResults: z.union([z.literal(20), z.literal(60), z.literal(100), z.literal(250), z.literal(500)]),
}

const schema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('business'),
    keyword: z.string().trim().min(1, 'Kata kunci wajib diisi').max(100),
    ...common,
  }),
  z.object({
    kind: z.literal('investor'),
    investorTypes: z.array(z.enum(INVESTOR_TYPE_IDS)).default([]),
    /** Investor types typed by the user when no preset fits. */
    customTypes: z.array(z.string().max(60, 'Jenis investor maksimal 60 karakter')).max(10).default([]),
    ...common,
  }),
])

export function parseSearchInput(
  raw: unknown,
  loadCities: (country: string) => City[],
  findOutlet: (id: number) => Outlet | undefined = () => undefined,
): { ok: true; value: CreateSearchInput } | { ok: false; error: string } {
  // Older clients send no kind: treat them as a business search.
  const withKind = raw && typeof raw === 'object' && !('kind' in raw) ? { ...raw, kind: 'business' } : raw
  const parsed = schema.safeParse(withKind)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }
  }
  const data = parsed.data
  const { city, district, radiusKm, maxResults } = data
  const outlet = data.outletId ? findOutlet(data.outletId) : undefined
  if (data.outletId) {
    if (!outlet) return { ok: false, error: 'Outlet tidak ditemukan. Pilih outlet lain.' }
    if (city || district) return { ok: false, error: 'Pilih kota atau outlet, jangan keduanya' }
    if (!radiusKm || !OUTLET_RADIUS_KM_OPTIONS.some((km) => km === radiusKm)) return { ok: false, error: 'Radius dari outlet 1 sampai 5 km' }
  } else if (radiusKm && !RADIUS_KM_OPTIONS.some((km) => km === radiusKm)) {
    return { ok: false, error: 'Radius kota minimal 5 km' }
  }
  const country = outlet?.country ?? data.country
  if (radiusKm && !city && !outlet) return { ok: false, error: 'Radius manual hanya untuk kota tertentu' }
  if (city && !loadCities(country).some((c) => c.name === city)) {
    return { ok: false, error: `Kota "${city}" tidak dikenal untuk ${country}` }
  }
  if (district && (!city || !loadKecamatan(country, city).includes(district))) {
    return { ok: false, error: `Kecamatan "${district}" tidak dikenal untuk ${city ?? 'kota ini'}` }
  }

  if (data.kind === 'investor') {
    const custom = data.customTypes.map((t) => t.trim()).filter(Boolean)
    if (data.investorTypes.length === 0 && custom.length === 0) return { ok: false, error: 'Pilih minimal satu jenis investor' }
  }
  const terms =
    data.kind === 'investor'
      ? investorQueries(data.investorTypes, data.customTypes)
      : { keyword: data.keyword, keywords: outlet ? splitKeywords(data.keyword) : null }
  return {
    ok: true,
    value: {
      kind: data.kind,
      ...terms,
      country,
      city: city ?? null,
      district: district ?? null,
      radiusM: radiusKm ? radiusKm * 1000 : null,
      maxResults,
      ...(outlet ? { outlet: { name: outlet.name, lat: outlet.lat, lng: outlet.lng } } : {}),
    },
  }
}

/** "kantor, sekolah, gym" is three searches around an outlet; null when it is just one. */
function splitKeywords(text: string): string[] | null {
  const terms = [...new Set(text.split(',').map((t) => t.trim()).filter(Boolean))].slice(0, MAX_KEYWORDS)
  return terms.length > 1 ? terms : null
}
