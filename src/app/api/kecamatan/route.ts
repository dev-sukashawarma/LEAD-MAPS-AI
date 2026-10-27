import { NextResponse } from 'next/server'
import { loadKecamatan } from '@/lib/places/kecamatan'

/** Kecamatan of one city, for the Cari Lead dropdown. */
export function GET(req: Request) {
  const params = new URL(req.url).searchParams
  const country = params.get('country') ?? ''
  const city = params.get('city') ?? ''
  if (!/^[A-Za-z]{2}$/.test(country) || !city) return NextResponse.json({ kecamatan: [] })
  return NextResponse.json({ kecamatan: loadKecamatan(country, city) })
}
