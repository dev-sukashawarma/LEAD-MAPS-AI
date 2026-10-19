import { NextResponse } from 'next/server'
import { listCountries } from '@/lib/places/cities'

export function GET() {
  return NextResponse.json(listCountries())
}