import { getDb } from '@/lib/db/client'
import { leadsToCsv } from '@/lib/leads/csv'
import { listLeads, type LeadKindFilter } from '@/lib/leads/repo'

const KINDS: LeadKindFilter[] = ['all', 'business', 'investor']

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams
  const requested = params.get('kind') as LeadKindFilter | null
  // Export follows the search on the Lead Tersimpan page.
  const q = (params.get('q') ?? '').trim().slice(0, 100)
  const kind = requested && KINDS.includes(requested) ? requested : 'all'
  const date = new Date().toISOString().slice(0, 10)
  return new Response(leadsToCsv(listLeads((await getDb()), kind, q)), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="leadmap-${kind}-${date}.csv"`,
    },
  })
}
