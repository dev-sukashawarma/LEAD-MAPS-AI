import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import type { City } from './types'

// City files are runtime data; the turbopackIgnore hints below stop Turbopack from tracing
// (and in dev, watching) the whole project because of these dynamic paths.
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
  if (!existsSync(/*turbopackIgnore: true*/ file)) return []
  const cities = (JSON.parse(readFileSync(/*turbopackIgnore: true*/ file, 'utf8')) as City[]).sort(
    (a, b) => b.population - a.population,
  )
  cache.set(file, cities)
  return cities
}

export function listCountries(dir = DEFAULT_DIR()): { code: string; name: string }[] {
  if (!existsSync(/*turbopackIgnore: true*/ dir)) return []
  const names = new Intl.DisplayNames(['en'], { type: 'region' })
  return readdirSync(/*turbopackIgnore: true*/ dir)
    .filter((f) => /^[A-Z]{2}\.json$/.test(f))
    .map((f) => {
      const code = f.slice(0, 2)
      return { code, name: names.of(code) ?? code }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}
const EARTH_RADIUS_KM = 6371
const toRad = (deg: number) => (deg * Math.PI) / 180

/** Great-circle distance in km. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)))
}

type Vec = [number, number, number]

const toVec = (c: { lat: number; lng: number }): Vec => [
  Math.cos(toRad(c.lat)) * Math.cos(toRad(c.lng)),
  Math.cos(toRad(c.lat)) * Math.sin(toRad(c.lng)),
  Math.sin(toRad(c.lat)),
]

const normalize = (v: Vec): Vec => {
  const n = Math.hypot(...v) || 1
  return [v[0] / n, v[1] / n, v[2] / n]
}

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

const MEC_ITERATIONS = 2000

/**
 * Radius (km, rounded to 10) of the smallest circle that holds every city of the
 * country. The centre comes from the Badoiu-Clarkson iteration on the sphere
 * (step towards the farthest city with a shrinking step), so dense regions such
 * as Java do not pull it off-centre, and countries crossing 180° work too.
 */
export function countryCoverageKm(cities: City[]): number {
  if (cities.length < 2) return 0
  const points = cities.map(toVec)
  let centre = normalize(points.reduce<Vec>((acc, p) => [acc[0] + p[0], acc[1] + p[1], acc[2] + p[2]], [0, 0, 0]))
  for (let i = 1; i <= MEC_ITERATIONS; i++) {
    const far = points.reduce((best, p) => (dot(p, centre) < dot(best, centre) ? p : best))
    centre = normalize([
      centre[0] + (far[0] - centre[0]) / (i + 1),
      centre[1] + (far[1] - centre[1]) / (i + 1),
      centre[2] + (far[2] - centre[2]) / (i + 1),
    ])
  }
  const lat = (Math.asin(Math.max(-1, Math.min(1, centre[2]))) * 180) / Math.PI
  const lng = (Math.atan2(centre[1], centre[0]) * 180) / Math.PI
  const farthest = Math.max(...cities.map((c) => haversineKm(lat, lng, c.lat, c.lng)))
  return Math.round(farthest / 10) * 10
}
