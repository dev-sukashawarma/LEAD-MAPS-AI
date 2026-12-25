import { NextResponse } from 'next/server'
import { listEligibleLeads } from '@/lib/campaigns/repo'
import { getDb } from '@/lib/db/client'

/** Leads the AI can start a chat with, with the profile fields shown in the Inbox. */
export async function GET() {
  return NextResponse.json(
    listEligibleLeads(await getDb()).map((l) => ({
      id: l.id,
      name: l.name,
      kind: l.kind,
      category: l.category,
      address: l.address,
      city: l.city,
      district: l.district,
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
