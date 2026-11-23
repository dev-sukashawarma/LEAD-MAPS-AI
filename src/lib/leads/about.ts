import { eq } from 'drizzle-orm'
import type { AiResponder, LeadFacts } from '@/lib/ai/responder'
import type { Db } from '@/lib/db/client'
import { leads, type Lead } from '@/lib/db/schema'

const countryNames = new Intl.DisplayNames(['id'], { type: 'region' })
const decimal = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })
const integer = new Intl.NumberFormat('id-ID')

export function leadFacts(lead: Lead): LeadFacts {
  return {
    name: lead.name,
    kind: lead.kind,
    category: lead.category,
    city: lead.city,
    country: lead.country,
    address: lead.address,
    website: lead.website,
    rating: lead.rating,
    ratingCount: lead.ratingCount,
    googleSummary: lead.summary,
    siteDescription: lead.siteDescription,
  }
}

/** Plain note built without AI, used when the AI is unavailable. */
export function fallbackAbout(f: LeadFacts): string {
  const what = f.category ? f.category.toLowerCase() : f.kind === 'investor' ? 'investor' : 'bisnis'
  const where = f.city ?? countryNames.of(f.country) ?? f.country
  const parts = [`${f.name} adalah ${what} di ${where}.`]
  if (f.rating != null) {
    parts.push(`Rating ${decimal.format(f.rating)} dari ${integer.format(f.ratingCount ?? 0)} ulasan di Google.`)
  }
  const description = f.googleSummary ?? f.siteDescription
  if (description) parts.push(/[.!?]$/.test(description) ? description : `${description}.`)
  return parts.join(' ')
}

/**
 * The lead's "Tentang" note: cached AI text, else a fresh AI summary (then cached),
 * else a plain fallback that is not cached so the AI is tried again next time.
 */
export async function getLeadAbout(
  db: Db,
  leadId: number,
  ai: AiResponder | null,
): Promise<{ about: string; source: 'cache' | 'ai' | 'fallback' } | null> {
  const lead = db.select().from(leads).where(eq(leads.id, leadId)).get()
  if (!lead) return null
  if (lead.about) return { about: lead.about, source: 'cache' }

  const facts = leadFacts(lead)
  try {
    if (!ai?.describeLead) throw new Error('AI cannot describe leads')
    const about = await ai.describeLead(facts)
    db.update(leads).set({ about }).where(eq(leads.id, leadId)).run()
    return { about, source: 'ai' }
  } catch (err) {
    console.error(`Lead ${leadId} about failed:`, err)
    return { about: fallbackAbout(facts), source: 'fallback' }
  }
}
