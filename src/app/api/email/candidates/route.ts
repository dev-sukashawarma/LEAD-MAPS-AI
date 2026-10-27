import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { listEmailCandidates } from '@/lib/email/repo'

/** Leads with an email address that have not been emailed yet, with their profile fields. */
export async function GET() {
  return NextResponse.json(
    listEmailCandidates(await getDb()).map((l) => ({
      id: l.id,
      name: l.name,
      kind: l.kind,
      category: l.category,
      address: l.address,
      city: l.city,
      country: l.country,
      phone: l.phoneE164,
      website: l.website,
      email: l.email,
      linkedin: l.linkedin,
      rating: l.rating,
      ratingCount: l.ratingCount,
      about: l.about,
    })),
  )
}
