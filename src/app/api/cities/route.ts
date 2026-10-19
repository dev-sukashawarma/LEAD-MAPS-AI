import { NextResponse } from 'next/server'
import { loadCities } from '@/lib/places/cities'

export function GET(req: Request) {
  const country = new URL(req.url).searchParams.get('country') ?? ''
  if (!/^[A-Za-z]{2}$/.test(country)) return NextResponse.json([])
  return NextResponse.json(loadCities(country).map((c) => c.name))
}