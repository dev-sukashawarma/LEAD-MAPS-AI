import { getDb } from '@/lib/db/client'
import { leadsToCsv } from '@/lib/leads/csv'
import { listLeads, type LeadKindFilter } from '@/lib/leads/repo'

const KINDS: LeadKindFilter[] = ['all', 'business', 'investor']

export function GET(req: Request) {
  const requested = new URL(req.url).searchParams.get('kind') as LeadKindFilter | null
  const kind = requested && KINDS.includes(requested) ? requested : 'all'
  const date = new Date().toISOString().slice(0, 10)
  return new Response(leadsToCsv(listLeads(getDb(), kind)), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="leadmap-${kind}-${date}.csv"`,
    },
  })
}
