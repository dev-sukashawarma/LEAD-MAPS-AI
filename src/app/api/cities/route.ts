import { NextResponse } from 'next/server'
import { autoRadius, countryCoverageKm, loadCities } from '@/lib/places/cities'

/** Cities of a country with their automatic search radius, plus the radius covering the whole country. */
export function GET(req: Request) {
  const country = new URL(req.url).searchParams.get('country') ?? ''
  if (!/^[A-Za-z]{2}$/.test(country)) return NextResponse.json({ cities: [], coverageKm: 0 })
  const cities = loadCities(country)
  return NextResponse.json({
    cities: cities.map((c) => ({ name: c.name, radiusKm: autoRadius(c.population) / 1000 })),
    coverageKm: countryCoverageKm(cities),
  })
}
