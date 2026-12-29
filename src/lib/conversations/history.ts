import { and, count, desc, eq, inArray, notLike, or, sql, type SQL } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { campaigns, conversations, leads, messages, outbox } from '@/lib/db/schema'
import { connectedAccounts } from '@/lib/wa-accounts/repo'

/**
 * Read-only view of the WhatsApp chats this workspace opened from its connected numbers, for the shop's own
 * dashboard (GET /api/wa-history). Chats on numbers that are no longer connected belong to older campaigns.
 */
const PAGE_MAX = 50
const MESSAGES_MAX = 100
const PREVIEW = 160

export type HistoryFilter = 'all' | 'replied'

/** SendWia can echo an opener with its variables still unfilled; the real text is already in the chat. */
const realMessage = or(eq(messages.author, 'template'), notLike(messages.body, '%{{var%}}%'))

const seconds = (d: Date | null) => (d ? Math.floor(d.getTime() / 1000) : null)

function openedFrom(db: Db): SQL | null {
  const phones = connectedAccounts(db).flatMap((a) => (a.phone ? [a.phone] : []))
  if (phones.length === 0) return null
  return and(inArray(conversations.waFromPhone, phones), eq(outbox.status, 'sent'))!
}

/** The product named in the opener: the template's first variable that is free text. */
const productOf = (vars: { text?: string; field?: string }[] | null) => vars?.find((v) => v.text)?.text ?? null

export function chatHistory(db: Db, { page = 1, limit = 20, filter = 'all' as HistoryFilter } = {}) {
  const size = Math.min(Math.max(limit, 1), PAGE_MAX)
  const empty = { totals: { sent: 0, delivered: 0, read: 0, replied: 0 }, total: 0, chats: [] }
  const mine = openedFrom(db)
  if (!mine) return empty

  // The opener is the only template message of a chat; its status is what Meta reported last.
  const opener = db
    .select({ status: messages.status })
    .from(messages)
    .where(and(eq(messages.conversationId, conversations.id), eq(messages.author, 'template')))
    .orderBy(desc(messages.id))
    .limit(1)
  const status = sql<string | null>`(${opener})`
  const replied = sql<number>`exists (select 1 from ${messages} where ${messages.conversationId} = ${conversations.id} and ${messages.direction} = 'in' and ${messages.createdAt} >= ${outbox.sentAt})`

  const totals = db
    .select({
      sent: count(),
      delivered: sql<number>`coalesce(sum(${status} in ('delivered', 'read') or ${replied}), 0)`,
      read: sql<number>`coalesce(sum(${status} = 'read' or ${replied}), 0)`,
      replied: sql<number>`coalesce(sum(${replied}), 0)`,
    })
    .from(conversations)
    .innerJoin(outbox, eq(outbox.leadId, conversations.leadId))
    .where(mine)
    .get()!

  const rows = db
    .select({
      id: conversations.id,
      name: leads.name,
      phone: leads.phoneE164,
      city: leads.city,
      category: leads.category,
      placeId: leads.placeId,
      stopped: sql<number>`${leads.status} = 'opted_out'`,
      needsHuman: conversations.needsHuman,
      variables: campaigns.variableMap,
      sentAt: outbox.sentAt,
      status,
      replied,
    })
    .from(conversations)
    .innerJoin(outbox, eq(outbox.leadId, conversations.leadId))
    .innerJoin(campaigns, eq(campaigns.id, outbox.campaignId))
    .innerJoin(leads, eq(leads.id, conversations.leadId))
    .where(filter === 'replied' ? and(mine, sql`${replied}`) : mine)
    .orderBy(desc(conversations.updatedAt), desc(conversations.id))
    .limit(size)
    .offset((Math.max(page, 1) - 1) * size)
    .all()

  return {
    totals,
    total: filter === 'replied' ? totals.replied : totals.sent,
    chats: rows.map(({ variables, placeId, stopped, replied: r, sentAt, ...row }) => {
      const last = db
        .select({ author: messages.author, body: messages.body, at: messages.createdAt })
        .from(messages)
        .where(and(eq(messages.conversationId, row.id), realMessage))
        .orderBy(desc(messages.createdAt), desc(messages.id))
        .limit(1)
        .get()
      return {
        ...row,
        test: placeId.startsWith('test-'),
        stopped: Boolean(stopped),
        replied: Boolean(r),
        product: productOf(variables),
        sentAt: seconds(sentAt),
        last: last ? { author: last.author, text: last.body.slice(0, PREVIEW), at: seconds(last.at) } : null,
      }
    }),
  }
}

/** One chat, oldest message first; only the newest hundred of a very long one. Null: not a chat of these numbers. */
export function chatMessages(db: Db, id: number) {
  const mine = openedFrom(db)
  const chat =
    mine &&
    db
      .select({ id: conversations.id })
      .from(conversations)
      .innerJoin(outbox, eq(outbox.leadId, conversations.leadId))
      .where(and(mine, eq(conversations.id, id)))
      .get()
  if (!chat) return null
  const newest = db
    .select({ id: messages.id, direction: messages.direction, author: messages.author, text: messages.body, status: messages.status, photo: sql<number>`${messages.mediaUrl} is not null`, at: messages.createdAt })
    .from(messages)
    .where(and(eq(messages.conversationId, id), realMessage))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(MESSAGES_MAX + 1)
    .all()
  return {
    more: newest.length > MESSAGES_MAX,
    messages: newest.slice(0, MESSAGES_MAX).reverse().map((m) => ({ ...m, photo: Boolean(m.photo), at: seconds(m.at) })),
  }
}
