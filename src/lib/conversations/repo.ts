import { and, asc, desc, eq, gt, inArray, max, sql } from 'drizzle-orm'
import { pauseForManualReply } from '@/lib/chatgercep/handoff'
import type { Db } from '@/lib/db/client'
import {
  conversations,
  jobs,
  leads,
  messages,
  type Conversation,
  type Lead,
  type Message,
} from '@/lib/db/schema'
import { accountName, getWaAccount, listWaAccounts, replyLinkReady } from '@/lib/wa-accounts/repo'
import type { WhatsAppClient } from '@/lib/whatsapp/client'
import { isEchoOf, LINKED_ID_PREFIX } from '@/lib/whatsapp/echo'
import { UncertainSendError } from '@/lib/whatsapp/send-errors'

export const REPLY_WINDOW_MS = 24 * 60 * 60_000

export type NewMessage = {
  conversationId: number
  direction: 'in' | 'out'
  author: Message['author']
  body: string
  mediaUrl?: string | null
  waMessageId?: string | null
  status?: string | null
}

export type ConversationListItem = Conversation & {
  leadName: string
  leadPhone: string | null
  intent: string | null
  optedOut: boolean
  lastMessage: string | null
  /** The lead's latest message is unanswered, the AI is not going to answer it, and a person still can. */
  needsReply: boolean
  /** The same, but the 24 hours are over: nobody can answer until the lead writes again. */
  missed: boolean
  /** Which of our numbers the chat is on, only when there is more than one. */
  waAccountName: string | null
}

/**
 * True when a person has to step in: the AI handed the chat over (until someone replies by
 * hand), or the lead's latest message is unanswered and no AI reply is on its way (an
 * automated message or menu, AI replies switched off, or a person took the chat over).
 */
export function waitingForHuman(needsHuman: boolean, lastDirection: 'in' | 'out' | undefined, aiReplyPending: boolean): boolean {
  return needsHuman || (lastDirection === 'in' && !aiReplyPending)
}

/**
 * Chats ChatGercep answers: waiting for its answer is not yet waiting for a person. The worker flags the chat when
 * that takes too long (watchHandedChats), and an answer reported before its question does not confuse this.
 */
function needsPerson(conv: Pick<Conversation, 'needsHuman' | 'handledBy'>, lastDirection: 'in' | 'out' | undefined, aiReplyPending: () => boolean): boolean {
  return conv.handledBy === 'chatgercep' ? conv.needsHuman : waitingForHuman(conv.needsHuman, lastDirection, aiReplyPending())
}

function hasPendingAiReply(db: Db, conversationId: number): boolean {
  return Boolean(
    db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.status, 'pending'), sql`json_extract(${jobs.payload}, '$.conversationId') = ${conversationId}`))
      .get(),
  )
}

export function getOrCreateConversation(db: Db, leadId: number, now: Date = new Date()): Conversation {
  db.insert(conversations)
    .values({ leadId, updatedAt: now })
    .onConflictDoNothing({ target: conversations.leadId })
    .run()
  return db.select().from(conversations).where(eq(conversations.leadId, leadId)).get()!
}

/**
 * The report of a reply sent through the linked device can arrive before the reply itself is recorded. That
 * report was then taken for a message typed by the owner: drop it and keep its id.
 */
function takeEarlyEcho(db: Db, msg: NewMessage): string | null {
  if (!msg.waMessageId?.startsWith(LINKED_ID_PREFIX)) return null
  const echo = db
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, msg.conversationId), eq(messages.author, 'human')))
    .orderBy(desc(messages.id))
    .limit(3)
    .all()
    .find(
      (m) =>
        m.waMessageId !== null &&
        !m.waMessageId.startsWith(LINKED_ID_PREFIX) &&
        Date.now() - m.createdAt.getTime() < 60_000 &&
        isEchoOf({ body: msg.body, mediaUrl: msg.mediaUrl ?? null }, m.body),
    )
  if (!echo) return null
  db.delete(messages).where(eq(messages.id, echo.id)).run()
  return echo.waMessageId
}

export function addMessage(db: Db, msg: NewMessage, now: Date = new Date()): Message {
  const echoId = takeEarlyEcho(db, msg)
  const row = db
    .insert(messages)
    .values({
      conversationId: msg.conversationId,
      direction: msg.direction,
      author: msg.author,
      body: msg.body,
      mediaUrl: msg.mediaUrl ?? null,
      waMessageId: msg.waMessageId ?? null,
      echoId,
      status: msg.status ?? null,
      createdAt: now,
    })
    .returning()
    .get()
  db.update(conversations).set({ updatedAt: now }).where(eq(conversations.id, msg.conversationId)).run()
  return row
}

export function isWithinReplyWindow(conv: Pick<Conversation, 'lastInboundAt'>, now: Date): boolean {
  return conv.lastInboundAt !== null && now.getTime() - conv.lastInboundAt.getTime() <= REPLY_WINDOW_MS
}

/**
 * Whether a free reply can go out now. Meta's 24 hours bind the official route; the linked device, like the phone
 * itself, may answer later too. Neither may write to someone who never replied: that takes a template.
 */
export function canReplyNow(
  db: Db,
  conv: Pick<Conversation, 'lastInboundAt' | 'waAccountId'>,
  now: Date,
  linkReady: (id: number | null) => boolean = (id) => replyLinkReady(db, id),
): boolean {
  return isWithinReplyWindow(conv, now) || (conv.lastInboundAt !== null && linkReady(conv.waAccountId))
}

export function setConversationMode(db: Db, id: number, mode: 'ai' | 'human', now: Date = new Date()): void {
  db.update(conversations)
    .set(mode === 'ai' ? { mode, needsHuman: false, updatedAt: now } : { mode, updatedAt: now })
    .where(eq(conversations.id, id))
    .run()

  if (mode === 'ai') {
    // When handed back to AI, queue an AI reply for the latest inbound message so the AI
    // immediately responds to or follows up on the prospect's last message.
    const lastInbound = db
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.conversationId, id), eq(messages.direction, 'in')))
      .orderBy(desc(messages.id))
      .get()

    if (lastInbound) {
      const hasPending = db
        .select({ id: jobs.id })
        .from(jobs)
        .where(
          and(
            eq(jobs.type, 'ai_reply'),
            eq(jobs.status, 'pending'),
            sql`json_extract(${jobs.payload}, '$.conversationId') = ${id}`,
          ),
        )
        .get()

      if (!hasPending) {
        db.insert(jobs)
          .values({
            type: 'ai_reply',
            payload: { conversationId: id, messageId: lastInbound.id, forceReply: true },
            status: 'pending',
            createdAt: now,
          })
          .run()
      }
    }
  }
}

/**
 * Removes a chat and its message history from the app (not from WhatsApp). The lead stays
 * saved and keeps its "contacted" status, so the AI will not message it again on its own;
 * if the lead writes again, a fresh chat starts.
 */
export function deleteConversation(db: Db, id: number): boolean {
  db.delete(jobs).where(sql`json_extract(${jobs.payload}, '$.conversationId') = ${id}`).run()
  // Messages go with the conversation (ON DELETE CASCADE).
  return db.delete(conversations).where(eq(conversations.id, id)).run().changes > 0
}

export function flagNeedsHuman(db: Db, id: number): void {
  db.update(conversations).set({ needsHuman: true }).where(eq(conversations.id, id)).run()
}

export function listConversations(db: Db, now: Date = new Date()): ConversationListItem[] {
  const rows = db
    .select({ conversation: conversations, lead: leads })
    .from(conversations)
    .innerJoin(leads, eq(conversations.leadId, leads.id))
    .orderBy(desc(conversations.updatedAt))
    .all()
  const accounts = listWaAccounts(db)
  const nameOf = (id: number | null) => {
    if (accounts.length < 2) return null
    const account = accounts.find((a) => a.id === id) ?? accounts.find((a) => a.status === 'connected') ?? accounts[0]
    return accountName(account)
  }
  // Two reads for all chats (instead of two per chat): the last message of each, and chats with a pending AI reply.
  const lastIds = db.select({ id: max(messages.id) }).from(messages).groupBy(messages.conversationId)
  const lastByConv = new Map(
    db
      .select({ conversationId: messages.conversationId, body: messages.body, direction: messages.direction })
      .from(messages)
      .where(inArray(messages.id, lastIds))
      .all()
      .map((m) => [m.conversationId, m]),
  )
  // SendWia can report ChatGercep's answer before the question it answers; show what was written last.
  const answered = rows.flatMap(({ conversation: c }) => (c.handledBy === 'chatgercep' && lastByConv.get(c.id)?.direction === 'in' ? [c.id] : []))
  if (answered.length > 0) {
    for (const m of db
      .select({ conversationId: messages.conversationId, body: messages.body, direction: messages.direction, at: max(messages.createdAt) })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(and(inArray(messages.conversationId, answered), eq(messages.author, 'chatgercep'), gt(messages.createdAt, conversations.lastInboundAt)))
      .groupBy(messages.conversationId)
      .all()) lastByConv.set(m.conversationId, m)
  }
  const pendingConvs = new Set(
    db.select({ payload: jobs.payload }).from(jobs).where(eq(jobs.status, 'pending')).all().map((j) => j.payload.conversationId),
  )
  // Asked once per number, not once per chat.
  const links = new Map<number | null, boolean>()
  const linkReady = (id: number | null) => {
    if (!links.has(id)) links.set(id, replyLinkReady(db, id))
    return links.get(id)!
  }
  return rows.map(({ conversation, lead }) => {
    const last = lastByConv.get(conversation.id)
    const waiting = needsPerson(conversation, last?.direction, () => pendingConvs.has(conversation.id))
    const open = canReplyNow(db, conversation, now, linkReady)
    return {
      ...conversation,
      leadName: lead.name,
      leadPhone: lead.phoneE164,
      intent: lead.intent,
      optedOut: lead.status === 'opted_out',
      lastMessage: last?.body ?? null,
      needsReply: waiting && open && lead.status === 'active',
      missed: waiting && !open && lead.status === 'active',
      waAccountName: nameOf(conversation.waAccountId),
    }
  })
}

/**
 * In the order of writing. What SendWia reported in a chat ChatGercep answers can come out of order, so those
 * messages are sorted by its clock; messages of this app, which has another clock, keep their place.
 */
function inOrder(conv: Conversation, list: Message[]): Message[] {
  if (conv.handledBy !== 'chatgercep') return list
  const reported = (m: Message) => m.author === 'lead' || m.author === 'chatgercep'
  const sorted = list.filter(reported).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id)
  let next = 0
  return list.map((m) => (reported(m) ? sorted[next++] : m))
}

export function getConversationDetail(
  db: Db,
  id: number,
  now: Date = new Date(),
): { conversation: Conversation; lead: Lead; messages: Message[]; canReply: boolean; needsReply: boolean } | null {
  const row = db
    .select({ conversation: conversations, lead: leads })
    .from(conversations)
    .innerJoin(leads, eq(conversations.leadId, leads.id))
    .where(eq(conversations.id, id))
    .get()
  if (!row) return null
  const open = canReplyNow(db, row.conversation, now)
  const list = db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, id))
    .orderBy(asc(messages.id))
    .all()
  return {
    ...row,
    messages: inOrder(row.conversation, list),
    canReply: row.lead.status === 'active' && open,
    needsReply: open && row.lead.status === 'active' && needsPerson(row.conversation, list.at(-1)?.direction, () => hasPendingAiReply(db, id)),
  }
}

export async function sendManualReply(
  db: Db,
  wa: WhatsAppClient | null,
  id: number,
  body: string,
  now: Date = new Date(),
  mediaUrl?: string | null,
): Promise<{ ok: true; warning?: string } | { ok: false; error: string }> {
  const detail = getConversationDetail(db, id, now)
  if (!detail) return { ok: false, error: 'Percakapan tidak ditemukan' }
  if (!detail.lead.phoneE164) return { ok: false, error: 'Lead tidak punya nomor' }
  if (!detail.canReply) {
    return { ok: false, error: 'Di luar jendela 24 jam: tunggu lead menulis lagi, baru bisa dibalas' }
  }
  if (!wa) return { ok: false, error: 'WhatsApp belum terhubung. Isi API key SendWia di WhatsApp AI → Kelola nomor.' }
  const from = detail.conversation.waAccountId
  // ChatGercep must not talk over this reply. It goes out anyway when ChatGercep cannot be told.
  const problem = detail.conversation.handledBy === 'chatgercep' ? await pauseForManualReply(db, detail.conversation, detail.lead.phoneE164) : null
  const done = {
    ok: true as const,
    ...(problem ? { warning: `Balasanmu dikirim, tapi ChatGercep tidak bisa dijeda dan mungkin ikut membalas. ${problem}` } : {}),
  }
  if (replyLinkReady(db, from)) {
    // The worker owns the linked device; it sends this within a few seconds.
    addMessage(db, { conversationId: id, direction: 'out', author: 'human', body, mediaUrl, status: 'pending' }, now)
    db.update(conversations).set({ needsHuman: false }).where(eq(conversations.id, id)).run()
    return done
  }
  let messageId: string
  try {
    ;({ messageId } = mediaUrl
      ? await wa.sendImage(detail.lead.phoneE164, mediaUrl, body === '[Foto]' ? undefined : body, from)
      : await wa.sendText(detail.lead.phoneE164, body, from))
  } catch (err) {
    console.error(`Manual reply in chat ${id} failed:`, err)
    return { ok: false, error: `Gagal terkirim: ${err instanceof Error ? err.message : String(err)}` }
  }
  addMessage(db, { conversationId: id, direction: 'out', author: 'human', body, mediaUrl, waMessageId: messageId, status: 'sent' }, now)
  // Someone answered by hand, so the handoff is dealt with and the AI takes the lead's next
  // message again. "Ambil Alih" is how to keep the AI out of the chat.
  db.update(conversations).set({ needsHuman: false }).where(eq(conversations.id, id)).run()
  return done
}

/** A queued reply older than this is not sent any more: the chat has moved on and the owner sees it failed. */
const MANUAL_REPLY_TTL_MS = 10 * 60_000
/** After a restart the linked device needs a moment; until then its replies wait instead of taking the paid route. */
const LINK_GRACE_MS = 60_000

/**
 * Sends manual replies queued for the linked device; without it they take the official route after all.
 * Runs without a client too, so replies nobody can send are shown as failed instead of waiting forever.
 */
export async function processManualReplies(db: Db, wa: WhatsAppClient | undefined, now: Date = new Date()): Promise<number> {
  // Cut off by a restart while sending: it may have left, so it is never repeated.
  db.update(messages).set({ status: 'unknown' }).where(and(eq(messages.author, 'human'), eq(messages.status, 'sending'))).run()

  const pending = db
    .select({ message: messages, conversation: conversations, lead: leads })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .innerJoin(leads, eq(conversations.leadId, leads.id))
    .where(and(eq(messages.author, 'human'), eq(messages.direction, 'out'), eq(messages.status, 'pending')))
    .orderBy(asc(messages.id))
    .all()
  const setStatus = (id: number, status: string, waMessageId?: string) =>
    db.update(messages).set({ status, ...(waMessageId ? { waMessageId } : {}) }).where(eq(messages.id, id)).run()

  let sent = 0
  for (const { message: m, conversation, lead } of pending) {
    const age = now.getTime() - m.createdAt.getTime()
    const fail = (reason: unknown) => {
      console.error(`Manual reply ${m.id} failed:`, reason)
      setStatus(m.id, 'failed')
      // Queueing it had cleared this; the lead still waits.
      flagNeedsHuman(db, conversation.id)
    }
    if (!lead.phoneE164 || lead.status !== 'active') {
      setStatus(m.id, 'failed')
      continue
    }
    if (age > MANUAL_REPLY_TTL_MS) {
      fail('waited too long')
      continue
    }
    if (!wa) continue
    const account = conversation.waAccountId === null ? undefined : getWaAccount(db, conversation.waAccountId)
    if (account?.linkStatus === 'connecting' && age < LINK_GRACE_MS) continue

    setStatus(m.id, 'sending')
    const options = { idempotencyKey: `manual-${m.id}-${m.createdAt.getTime()}` }
    try {
      const { messageId } = m.mediaUrl
        ? await wa.sendImage(lead.phoneE164, m.mediaUrl, m.body === '[Foto]' ? undefined : m.body, conversation.waAccountId, options)
        : await wa.sendText(lead.phoneE164, m.body, conversation.waAccountId, options)
      setStatus(m.id, 'sent', messageId)
      sent++
    } catch (err) {
      if (err instanceof UncertainSendError) setStatus(m.id, 'unknown')
      else fail(err)
    }
  }
  return sent
}
