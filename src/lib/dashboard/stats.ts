import { count, desc, eq } from 'drizzle-orm'
import { listCampaigns, type CampaignSummary } from '@/lib/campaigns/repo'
import type { Db } from '@/lib/db/client'
import { conversations, leads, messages, searches, type Search } from '@/lib/db/schema'

export type LeadStatusKey = 'new' | 'contacted' | 'unreachable' | 'no_phone'

export type LeadStatusGroup = { key: LeadStatusKey; label: string; count: number }

export type DashboardData = {
  totals: { leads: number; searches: number; activeCampaigns: number; messagesSent: number }
  leadStatus: LeadStatusGroup[]
  recentSearches: Pick<Search, 'id' | 'keyword' | 'country' | 'city' | 'status' | 'resultCount' | 'createdAt'>[]
  activeCampaigns: CampaignSummary[]
  latestReplies: { conversationId: number; leadName: string; body: string; createdAt: Date }[]
  needsHumanCount: number
}

const STATUS_GROUPS: { key: LeadStatusKey; label: string; statuses: string[] }[] = [
  { key: 'new', label: 'Belum dihubungi', statuses: ['new', 'queued'] },
  { key: 'contacted', label: 'Sudah dihubungi', statuses: ['contacted'] },
  { key: 'unreachable', label: 'Bukan WhatsApp', statuses: ['invalid', 'skipped_landline'] },
  { key: 'no_phone', label: 'Tanpa nomor', statuses: ['no_phone'] },
]

const LIST_LIMIT = 4

export function getDashboardData(db: Db): DashboardData {
  const byStatus = db.select({ status: leads.waStatus, n: count() }).from(leads).groupBy(leads.waStatus).all()
  const leadStatus = STATUS_GROUPS.map(({ key, label, statuses }) => ({
    key,
    label,
    count: byStatus.filter((r) => statuses.includes(r.status)).reduce((sum, r) => sum + r.n, 0),
  }))

  const campaigns = listCampaigns(db).filter((c) => c.status !== 'done')

  const latestReplies = db
    .select({
      conversationId: messages.conversationId,
      leadName: leads.name,
      body: messages.body,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .innerJoin(leads, eq(conversations.leadId, leads.id))
    .where(eq(messages.direction, 'in'))
    .orderBy(desc(messages.id))
    .limit(LIST_LIMIT)
    .all()

  return {
    totals: {
      leads: leadStatus.reduce((sum, g) => sum + g.count, 0),
      searches: db.select({ n: count() }).from(searches).get()?.n ?? 0,
      activeCampaigns: campaigns.filter((c) => c.status === 'running').length,
      messagesSent: db.select({ n: count() }).from(messages).where(eq(messages.direction, 'out')).get()?.n ?? 0,
    },
    leadStatus,
    recentSearches: db
      .select({
        id: searches.id,
        keyword: searches.keyword,
        country: searches.country,
        city: searches.city,
        status: searches.status,
        resultCount: searches.resultCount,
        createdAt: searches.createdAt,
      })
      .from(searches)
      .orderBy(desc(searches.id))
      .limit(LIST_LIMIT)
      .all(),
    activeCampaigns: campaigns.slice(0, LIST_LIMIT),
    latestReplies,
    needsHumanCount:
      db.select({ n: count() }).from(conversations).where(eq(conversations.needsHuman, true)).get()?.n ?? 0,
  }
}
