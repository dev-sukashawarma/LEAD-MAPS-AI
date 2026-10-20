import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  autoRadius,
  countryCoverageKm,
  haversineKm,
  buildCityIndex,
  listCountries,
  loadCities,
  parseGeonamesLine,
} from '@/lib/places/cities'

// GeoNames columns: 0 id, 1 name, 2 asciiname, 3 alternatenames, 4 lat, 5 lng,
// 6 feature class, 7 feature code, 8 country, ... 14 population
function line(name: string, country: string, pop: number, lat = 1, lng = 2) {
  const cols = Array(19).fill('')
  cols[0] = '1'
  cols[1] = name
  cols[4] = String(lat)
  cols[5] = String(lng)
  cols[8] = country
  cols[14] = String(pop)
  return cols.join('\t')
}

describe('parseGeonamesLine', () => {
  it('parses name, coordinates, country and population', () => {
    expect(parseGeonamesLine(line('Dubai', 'AE', 3_000_000, 25.2, 55.3))).toEqual({
      country: 'AE',
      city: { name: 'Dubai', lat: 25.2, lng: 55.3, population: 3_000_000 },
    })
  })

  it('returns null for malformed lines', () => {
    expect(parseGeonamesLine('')).toBeNull()
    expect(parseGeonamesLine('a\tb\tc')).toBeNull()
  })
})

describe('buildCityIndex', () => {
  it('groups by country, sorts by population and keeps top N unique names', () => {
    const index = buildCityIndex(
      [
        line('Small', 'US', 20_000),
        line('Big', 'US', 9_000_000),
        line('Mid', 'US', 500_000),
        line('Big', 'US', 30_000),
        line('Dubai', 'AE', 3_000_000),
      ],
      2,
    )
    expect(index.US.map((c) => c.name)).toEqual(['Big', 'Mid'])
    expect(index.US[0].population).toBe(9_000_000)
    expect(index.AE.map((c) => c.name)).toEqual(['Dubai'])
  })
})

describe('autoRadius', () => {
  it('scales radius with population, capped at 50 km', () => {
    expect(autoRadius(50_000)).toBe(10_000)
    expect(autoRadius(500_000)).toBe(25_000)
    expect(autoRadius(8_000_000)).toBe(50_000)
  })
})

describe('loadCities / listCountries', () => {
  it('reads per-country JSON files from a directory', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cities-'))
    writeFileSync(
      path.join(dir, 'AE.json'),
      JSON.stringify([{ name: 'Dubai', lat: 25.2, lng: 55.3, population: 3_000_000 }]),
    )
    writeFileSync(path.join(dir, 'US.json'), JSON.stringify([]))
    expect(loadCities('ae', dir)[0].name).toBe('Dubai')
    expect(loadCities('ZZ', dir)).toEqual([])
    expect(listCountries(dir)).toEqual([
      { code: 'AE', name: 'United Arab Emirates' },
      { code: 'US', name: 'United States' },
    ])
  })
})
describe('haversineKm / countryCoverageKm', () => {
  it('measures great-circle distance', () => {
    // Jakarta to Surabaya is about 663 km in a straight line.
    expect(Math.round(haversineKm(-6.2088, 106.8456, -7.2575, 112.7521))).toBeGreaterThan(655)
    expect(Math.round(haversineKm(-6.2088, 106.8456, -7.2575, 112.7521))).toBeLessThan(670)
    expect(haversineKm(10, 20, 10, 20)).toBe(0)
  })

  it('returns the distance from the centre to the farthest city, rounded to 10 km', () => {
    const cities = [
      { name: 'A', lat: 0, lng: 0, population: 1 },
      { name: 'B', lat: 0, lng: 90, population: 1 },
    ]
    // Centre is (0, 45); both cities are a quarter of the equator / 2 away (~5,004 km).
    expect(countryCoverageKm(cities)).toBe(5000)
    expect(countryCoverageKm([{ name: 'Solo', lat: 1, lng: 1, population: 1 }])).toBe(0)
    expect(countryCoverageKm([])).toBe(0)
  })

  it('covers Indonesia from Sumatra to Papua with the real city index', () => {
    const km = countryCoverageKm(loadCities('ID'))
    // Sabang to Merauke is ~5,100 km, so the enclosing circle is ~2,500-2,700 km.
    expect(km).toBeGreaterThan(2400)
    expect(km).toBeLessThan(2800)
  })
})
