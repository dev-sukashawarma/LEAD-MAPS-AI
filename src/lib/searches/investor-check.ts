import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { AiResponder, InvestorCandidate, InvestorVerdict } from '@/lib/ai/responder'
import type { Db } from '@/lib/db/client'
import { leads, searchResults, searches } from '@/lib/db/schema'
import { defaultEnrichDeps, fetchSiteSummary, isSocialProfile, type EnrichDeps } from '@/lib/enrich/website'

const BATCH = 10
/** After a failed AI call, wait before trying again so a gateway outage is not hammered. */
const RETRY_AFTER_MS = 60_000
let failedAt = 0

async function siteSummary(website: string | null, deps: EnrichDeps): Promise<string | null> {
  if (!website || isSocialProfile(website)) return null
  return fetchSiteSummary(website, deps).catch(() => null)
}

async function judge(ai: AiResponder, candidates: InvestorCandidate[]): Promise<Map<number, InvestorVerdict>> {
  const verdicts = await ai.checkInvestors!(candidates)
  return new Map(verdicts.map((v) => [v.id, v]))
}

/**
 * Asks the AI whether places from investor searches (and leads saved as investors) are real
 * investors, a few at a time, reading each website's title and description first. The verdict
 * and a short reason are stored so the search page and Lead Tersimpan can show them.
 */
export async function processInvestorChecks(db: Db, ai: AiResponder, deps: EnrichDeps = defaultEnrichDeps, now = Date.now()): Promise<number> {
  if (!ai.checkInvestors || now - failedAt < RETRY_AFTER_MS) return 0
  try {
    const results = db
      .select()
      .from(searchResults)
      .where(
        and(
          isNull(searchResults.investorCheck),
          inArray(searchResults.searchId, db.select({ id: searches.id }).from(searches).where(eq(searches.kind, 'investor'))),
        ),
      )
      .limit(BATCH)
      .all()
    if (results.length > 0) {
      const candidates = await Promise.all(
        results.map(async (r) => ({
          id: r.id,
          name: r.name,
          category: r.category,
          city: r.city,
          website: r.website,
          summary: r.summary,
          site: await siteSummary(r.website, deps),
        })),
      )
      const verdicts = await judge(ai, candidates)
      for (const r of results) {
        const v = verdicts.get(r.id)
        db.update(searchResults)
          .set({ investorCheck: v?.verdict ?? 'unsure', investorReason: v?.reason ?? 'AI tidak memberi penilaian' })
          .where(eq(searchResults.id, r.id))
          .run()
        // A lead saved before the check finished gets the same verdict.
        if (v) {
          db.update(leads)
            .set({ investorCheck: v.verdict, investorReason: v.reason })
            .where(and(eq(leads.placeId, r.placeId), eq(leads.kind, 'investor'), isNull(leads.investorCheck)))
            .run()
        }
      }
      return results.length
    }

    // Investor leads saved before this check existed.
    const saved = db
      .select()
      .from(leads)
      .where(and(eq(leads.kind, 'investor'), isNull(leads.investorCheck)))
      .limit(BATCH)
      .all()
    if (saved.length === 0) return 0
    const candidates = await Promise.all(
      saved.map(async (l) => ({
        id: l.id,
        name: l.name,
        category: l.category,
        city: l.city,
        website: l.website,
        summary: l.summary,
        site: l.siteDescription ?? (await siteSummary(l.website, deps)),
      })),
    )
    const verdicts = await judge(ai, candidates)
    for (const l of saved) {
      const v = verdicts.get(l.id)
      db.update(leads)
        .set({ investorCheck: v?.verdict ?? 'unsure', investorReason: v?.reason ?? 'AI tidak memberi penilaian' })
        .where(eq(leads.id, l.id))
        .run()
    }
    return saved.length
  } catch (err) {
    failedAt = now
    console.error('Investor check failed:', err)
    return 0
  }
}
