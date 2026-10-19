import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import type { City } from './types'

const DEFAULT_DIR = () => path.join(process.cwd(), 'data', 'cities')

export function parseGeonamesLine(line: string): { country: string; city: City } | null {
  const cols = line.split('\t')
  if (cols.length < 15) return null
  const lat = Number(cols[4])
  const lng = Number(cols[5])
  const population = Number(cols[14])
  if (!cols[1] || !cols[8] || Number.isNaN(lat) || Number.isNaN(lng)) return null
  return {
    country: cols[8],
    city: { name: cols[1], lat, lng, population: Number.isNaN(population) ? 0 : population },
  }
}

export function buildCityIndex(lines: Iterable<string>, perCountry = 200): Record<string, City[]> {
  const byCountry: Record<string, City[]> = {}
  for (const line of lines) {
    const parsed = parseGeonamesLine(line)
    if (!parsed) continue
    ;(byCountry[parsed.country] ??= []).push(parsed.city)
  }
  const index: Record<string, City[]> = {}
  for (const [country, cities] of Object.entries(byCountry)) {
    const seen = new Set<string>()
    index[country] = cities
      .sort((a, b) => b.population - a.population)
      .filter((c) => (seen.has(c.name) ? false : (seen.add(c.name), true)))
      .slice(0, perCountry)
  }
  return index
}

export function autoRadius(population: number): number {
  if (population < 100_000) return 10_000
  if (population < 1_000_000) return 25_000
  return 50_000
}

const cache = new Map<string, City[]>()

export function loadCities(country: string, dir = DEFAULT_DIR()): City[] {
  const file = path.join(dir, `${country.toUpperCase()}.json`)
  const cached = cache.get(file)
  if (cached) return cached
  if (!existsSync(file)) return []
  const cities = (JSON.parse(readFileSync(file, 'utf8')) as City[]).sort(
    (a, b) => b.population - a.population,
  )
  cache.set(file, cities)
  return cities
}

export function listCountries(dir = DEFAULT_DIR()): { code: string; name: string }[] {
  if (!existsSync(dir)) return []
  const names = new Intl.DisplayNames(['en'], { type: 'region' })
  return readdirSync(dir)
    .filter((f) => /^[A-Z]{2}\.json$/.test(f))
    .map((f) => {
      const code = f.slice(0, 2)
      return { code, name: names.of(code) ?? code }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}