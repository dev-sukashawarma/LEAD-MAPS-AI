import { z } from 'zod'
import type { City } from '@/lib/places/types'

export const MAX_RESULT_OPTIONS = [20, 60, 100, 250, 500] as const
export const RADIUS_KM_OPTIONS = [5, 10, 25, 50] as const

export type CreateSearchInput = {
  keyword: string
  country: string
  city: string | null
  radiusM: number | null
  maxResults: number
}

const schema = z.object({
  keyword: z.string().trim().min(1, 'Kata kunci wajib diisi').max(100),
  country: z
    .string()
    .length(2)
    .transform((s) => s.toUpperCase()),
  city: z.string().trim().min(1).nullish(),
  radiusKm: z
    .union([z.literal(5), z.literal(10), z.literal(25), z.literal(50)])
    .nullish(),
  maxResults: z.union([
    z.literal(20),
    z.literal(60),
    z.literal(100),
    z.literal(250),
    z.literal(500),
  ]),
})

export function parseSearchInput(
  raw: unknown,
  loadCities: (country: string) => City[],
): { ok: true; value: CreateSearchInput } | { ok: false; error: string } {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }
  }
  const { keyword, country, city, radiusKm, maxResults } = parsed.data
  if (radiusKm && !city) return { ok: false, error: 'Radius manual hanya untuk kota tertentu' }
  if (city && !loadCities(country).some((c) => c.name === city)) {
    return { ok: false, error: `Kota "${city}" tidak dikenal untuk ${country}` }
  }
  return {
    ok: true,
    value: {
      keyword,
      country,
      city: city ?? null,
      radiusM: radiusKm ? radiusKm * 1000 : null,
      maxResults,
    },
  }
}