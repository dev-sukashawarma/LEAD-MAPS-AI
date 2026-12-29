import { count, desc, eq, gte } from 'drizzle-orm'
import { listConversations } from '@/lib/conversations/repo'
import type { Db } from '@/lib/db/client'
import { conversations, leads, messages, searches, type Search } from '@/lib/db/schema'

export type LeadStatusKey = 'new' | 'contacted' | 'unreachable' | 'no_phone'

export type LeadStatusGroup = { key: LeadStatusKey; label: string; count: number }

/** One day of activity, in the dashboard's time zone. */
export type DailyActivity = { day: string; leads: number; sent: number; replies: number }

export type DashboardData = {
  totals: { leads: number; searches: number; messagesSent: number; repliesReceived: number; chats: number; waiting: number }
  leadStatus: LeadStatusGroup[]
  daily: DailyActivity[]
  recentSearches: Pick<Search, 'id' | 'keyword' | 'country' | 'city' | 'outlet' | 'status' | 'resultCount' | 'createdAt'>[]
  /** Chats whose last lead message waits for a person. */
  waitingChats: { conversationId: number; leadName: string; lastMessage: string | null; updatedAt: Date }[]
  latestReplies: { conversationId: number; leadName: string; body: string; createdAt: Date }[]
}

const STATUS_GROUPS: { key: LeadStatusKey; label: string; statuses: string[] }[] = [
  { key: 'new', label: 'Belum dihubungi', statuses: ['new', 'queued'] },
  { key: 'contacted', label: 'Sudah dihubungi', statuses: ['contacted'] },
  { key: 'unreachable', label: 'Bukan WhatsApp', statuses: ['invalid', 'skipped_landline'] },
  { key: 'no_phone', label: 'Tanpa nomor', statuses: ['no_phone'] },
]

const LIST_LIMIT = 4
const DAY_MS = 24 * 60 * 60_000
export const ACTIVITY_DAYS = 14
export const DASHBOARD_TIME_ZONE = 'Asia/Jakarta'

/** Leads saved, messages sent and replies received per day for the last `days` days. */
export function dailyActivity(db: Db, now: Date, days = ACTIVITY_DAYS, timeZone = DASHBOARD_TIME_ZONE): DailyActivity[] {
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const series = Array.from({ length: days }, (_, i) => ({
    day: dayKey.format(new Date(now.getTime() - (days - 1 - i) * DAY_MS)),
    leads: 0,
    sent: 0,
    replies: 0,
  }))
  const byDay = new Map(series.map((d) => [d.day, d]))
  // One extra day covers the time-zone offset; rows outside the window are ignored.
  const since = new Date(now.getTime() - (days + 1) * DAY_MS)

  for (const row of db.select({ at: leads.createdAt }).from(leads).where(gte(leads.createdAt, since)).all()) {
    const d = byDay.get(dayKey.format(row.at))
    if (d) d.leads++
  }
  const sentMessages = db
    .select({ at: messages.createdAt, direction: messages.direction })
    .from(messages)
    .where(gte(messages.createdAt, since))
    .all()
  for (const row of sentMessages) {
    const d = byDay.get(dayKey.format(row.at))
    if (!d) continue
    if (row.direction === 'out') d.sent++
    else d.replies++
  }
  return series
}

export function getDashboardData(db: Db, now: Date = new Date()): DashboardData {
  const byStatus = db.select({ status: leads.waStatus, n: count() }).from(leads).groupBy(leads.waStatus).all()
  const leadStatus = STATUS_GROUPS.map(({ key, label, statuses }) => ({
    key,
    label,
    count: byStatus.filter((r) => statuses.includes(r.status)).reduce((sum, r) => sum + r.n, 0),
  }))

  const chats = listConversations(db, now)
  const waiting = chats.filter((c) => c.needsReply)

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

  const messageCount = (direction: 'in' | 'out') =>
    db.select({ n: count() }).from(messages).where(eq(messages.direction, direction)).get()?.n ?? 0

  return {
    totals: {
      leads: leadStatus.reduce((sum, g) => sum + g.count, 0),
      searches: db.select({ n: count() }).from(searches).get()?.n ?? 0,
      messagesSent: messageCount('out'),
      repliesReceived: messageCount('in'),
      chats: chats.length,
      waiting: waiting.length,
    },
    leadStatus,
    daily: dailyActivity(db, now),
    recentSearches: db
      .select({
        id: searches.id,
        keyword: searches.keyword,
        country: searches.country,
        city: searches.city,
        outlet: searches.outlet,
        status: searches.status,
        resultCount: searches.resultCount,
        createdAt: searches.createdAt,
      })
      .from(searches)
      .orderBy(desc(searches.id))
      .limit(LIST_LIMIT)
      .all(),
    waitingChats: waiting.slice(0, LIST_LIMIT).map((c) => ({
      conversationId: c.id,
      leadName: c.leadName,
      lastMessage: c.lastMessage,
      updatedAt: c.updatedAt,
    })),
    latestReplies,
  }
}
