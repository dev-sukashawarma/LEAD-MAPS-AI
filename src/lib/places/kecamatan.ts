import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

// Built by scripts/build-kecamatan.ts; runtime data like the city lists (see cities.ts).
const DEFAULT_DIR = () => path.join(process.cwd(), 'data', 'kecamatan')

const cache = new Map<string, Record<string, string[]>>()

/** Kecamatan (districts) of a city, alphabetical; empty when the country or city has none listed. */
export function loadKecamatan(country: string, city: string, dir = DEFAULT_DIR()): string[] {
  const file = path.join(dir, `${country.toUpperCase()}.json`)
  let byCity = cache.get(file)
  if (!byCity) {
    byCity = existsSync(/*turbopackIgnore: true*/ file)
      ? (JSON.parse(readFileSync(/*turbopackIgnore: true*/ file, 'utf8')) as Record<string, string[]>)
      : {}
    cache.set(file, byCity)
  }
  return byCity[city] ?? []
}

/** "Kec. Beji" / "Kecamatan Beji" in a Google address, if there is one. */
export function kecamatanFromAddress(address: string | null): string | null {
  const match = address?.match(/\bKec(?:amatan|\.)\s+([^,]+)/i)
  return match ? match[1].trim() : null
}

/**
 * Whether a place found for one kecamatan really lies there: its address names that
 * kecamatan, or names none at all (many Google addresses leave it out).
 */
export function inKecamatan(address: string | null, kecamatan: string): boolean {
  const named = kecamatanFromAddress(address)
  if (!named) return true
  const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
  return norm(named) === norm(kecamatan)
}
