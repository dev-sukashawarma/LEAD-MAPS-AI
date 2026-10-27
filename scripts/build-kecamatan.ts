/**
 * Builds data/kecamatan/ID.json: the kecamatan (districts) of each Indonesian city in
 * data/cities/ID.json, so Cari Lead can search one kecamatan at a time.
 *
 * Usage: npx tsx scripts/build-kecamatan.ts <regencies.csv> <districts.csv>
 * The CSVs come from github.com/edwardsamuel/Wilayah-Administratif-Indonesia (csv/).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { City } from '@/lib/places/types'

const [regencyFile, districtFile] = process.argv.slice(2)
if (!regencyFile || !districtFile) {
  console.error('Usage: npx tsx scripts/build-kecamatan.ts <regencies.csv> <districts.csv>')
  process.exit(1)
}

const rows = (file: string) =>
  readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.split(','))

const titleCase = (text: string) => text.toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase())

// "KOTA B A T A M" in the source: join letters spelled out one by one.
const unspace = (name: string) => name.replace(/\b([A-Z])(?: ([A-Z])\b)+/g, (whole) => whole.replace(/ /g, ''))

const regencies = rows(regencyFile).map(([id, , raw]) => {
  const name = unspace(raw.trim())
  return {
    id,
    name,
    isCity: /^KOTA /.test(name),
    bare: name.replace(/^(KOTA ADMINISTRASI|KOTA ADM\.|KOTA|KABUPATEN ADMINISTRASI|KABUPATEN|KAB\.)\s+/, '').trim(),
  }
})

// City names in the city list are partly English ("South Tangerang", "Jambi City").
const DIRECTIONS: Record<string, string> = { NORTH: 'UTARA', SOUTH: 'SELATAN', EAST: 'TIMUR', WEST: 'BARAT', CENTRAL: 'TENGAH' }
function indonesianName(name: string): string {
  const upper = name.toUpperCase().replace(/ CITY$/, '').trim()
  const [first, ...rest] = upper.split(' ')
  return DIRECTIONS[first] && rest.length ? `${rest.join(' ')} ${DIRECTIONS[first]}` : upper
}
const districtsByRegency = new Map<string, string[]>()
for (const [, regencyId, name] of rows(districtFile)) {
  const list = districtsByRegency.get(regencyId) ?? []
  list.push(titleCase(name.trim()))
  districtsByRegency.set(regencyId, list)
}

const cities = JSON.parse(readFileSync(path.join('data', 'cities', 'ID.json'), 'utf8')) as City[]
const out: Record<string, string[]> = {}
let matched = 0
for (const city of cities) {
  const wanted = indonesianName(city.name)
  // "Palangkaraya" / "PALANGKA RAYA": compare without spaces too.
  const compact = (text: string) => text.replace(/\s+/g, '')
  const exact = regencies.filter((r) => r.bare === wanted || compact(r.bare) === compact(wanted))
  // A city name that is also a regency's (Bandung, Bogor, Bekasi...) means the kota, not the kabupaten.
  const chosen = exact.some((r) => r.isCity)
    ? exact.filter((r) => r.isCity)
    : exact.length
      ? exact
      : regencies.filter((r) => r.isCity && r.bare.startsWith(`${wanted} `)) // Jakarta Selatan, Jakarta Timur, ...
  const districts = [...new Set(chosen.flatMap((r) => districtsByRegency.get(r.id) ?? []))].sort((a, b) => a.localeCompare(b, 'id'))
  if (districts.length) {
    out[city.name] = districts
    matched++
  }
}

mkdirSync(path.join('data', 'kecamatan'), { recursive: true })
writeFileSync(path.join('data', 'kecamatan', 'ID.json'), JSON.stringify(out))
console.log(`Kecamatan for ${matched} of ${cities.length} cities`)
