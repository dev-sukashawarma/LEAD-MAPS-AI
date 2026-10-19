import { z } from 'zod'
import type { City } from '@/lib/places/types'
import { INVESTOR_TYPE_IDS, investorQueries } from './investor'

export const MAX_RESULT_OPTIONS = [20, 60, 100, 250, 500] as const
export const RADIUS_KM_OPTIONS = [5, 10, 25, 50] as const

export type CreateSearchInput = {
  kind: 'business' | 'investor'
  keyword: string
  keywords: string[] | null
  country: string
  city: string | null
  radiusM: number | null
  maxResults: number
}

const common = {
  country: z
    .string()
    .length(2)
    .transform((s) => s.toUpperCase()),
  city: z.string().trim().min(1).nullish(),
  radiusKm: z.union([z.literal(5), z.literal(10), z.literal(25), z.literal(50)]).nullish(),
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
    investorTypes: z.array(z.enum(INVESTOR_TYPE_IDS)).min(1, 'Pilih minimal satu jenis investor'),
    ...common,
  }),
])

export function parseSearchInput(
  raw: unknown,
  loadCities: (country: string) => City[],
): { ok: true; value: CreateSearchInput } | { ok: false; error: string } {
  // Older clients send no kind: treat them as a business search.
  const withKind = raw && typeof raw === 'object' && !('kind' in raw) ? { ...raw, kind: 'business' } : raw
  const parsed = schema.safeParse(withKind)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }
  }
  const data = parsed.data
  const { country, city, radiusKm, maxResults } = data
  if (radiusKm && !city) return { ok: false, error: 'Radius manual hanya untuk kota tertentu' }
  if (city && !loadCities(country).some((c) => c.name === city)) {
    return { ok: false, error: `Kota "${city}" tidak dikenal untuk ${country}` }
  }

  const terms =
    data.kind === 'investor' ? investorQueries(data.investorTypes) : { keyword: data.keyword, keywords: null }
  return {
    ok: true,
    value: {
      kind: data.kind,
      ...terms,
      country,
      city: city ?? null,
      radiusM: radiusKm ? radiusKm * 1000 : null,
      maxResults,
    },
  }
}
