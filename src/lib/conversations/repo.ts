import { and, asc, desc, eq, inArray, max, sql } from 'drizzle-orm'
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
import { accountName, listWaAccounts, usesLinkedWhatsApp } from '@/lib/wa-accounts/repo'
import type { WhatsAppClient } from '@/lib/whatsapp/client'

export const REPLY_WINDOW_MS = 24 * 60 * 60_000

export type NewMessage = {
  conversationId: number
  direction: 'in' | 'out'
  author: 'lead' | 'ai' | 'human' | 'template'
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
  /** The lead's latest message is unanswered and the AI is not going to answer it. */
  needsReply: boolean
  /** Which of our numbers the chat is on, only when more than one number is linked. */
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

export function addMessage(db: Db, msg: NewMessage, now: Date = new Date()): Message {
  const row = db
    .insert(messages)
    .values({
      conversationId: msg.conversationId,
      direction: msg.direction,
      author: msg.author,
      body: msg.body,
      mediaUrl: msg.mediaUrl ?? null,
      waMessageId: msg.waMessageId ?? null,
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

export function listConversations(db: Db): ConversationListItem[] {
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
  const pendingConvs = new Set(
    db.select({ payload: jobs.payload }).from(jobs).where(eq(jobs.status, 'pending')).all().map((j) => j.payload.conversationId),
  )
  return rows.map(({ conversation, lead }) => {
    const last = lastByConv.get(conversation.id)
    return {
      ...conversation,
      leadName: lead.name,
      leadPhone: lead.phoneE164,
      intent: lead.intent,
      optedOut: lead.status === 'opted_out',
      lastMessage: last?.body ?? null,
      needsReply: waitingForHuman(conversation.needsHuman, last?.direction, pendingConvs.has(conversation.id)),
      waAccountName: nameOf(conversation.waAccountId),
    }
  })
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
  const list = db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, id))
    .orderBy(asc(messages.id))
    .all()
  return {
    ...row,
    messages: list,
    canReply: row.lead.status === 'active' && (usesLinkedWhatsApp(db) || isWithinReplyWindow(row.conversation, now)),
    needsReply: waitingForHuman(row.conversation.needsHuman, list.at(-1)?.direction, hasPendingAiReply(db, id)),
  }
}

export async function sendManualReply(
  db: Db,
  wa: WhatsAppClient,
  id: number,
  body: string,
  now: Date = new Date(),
  mediaUrl?: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const detail = getConversationDetail(db, id, now)
  if (!detail) return { ok: false, error: 'Percakapan tidak ditemukan' }
  if (!detail.lead.phoneE164) return { ok: false, error: 'Lead tidak punya nomor' }
  if (!detail.canReply) {
    return { ok: false, error: 'Di luar jendela 24 jam: hanya template yang boleh dikirim' }
  }
  if (usesLinkedWhatsApp(db)) {
    // The QR-linked account lives in the worker, which sends this on its next tick.
    addMessage(db, { conversationId: id, direction: 'out', author: 'human', body, mediaUrl, status: 'pending' }, now)
  } else {
    let messageId: string
    if (mediaUrl && wa.sendImage) {
      const res = await wa.sendImage(detail.lead.phoneE164, mediaUrl, body === '[Foto]' ? undefined : body, detail.conversation.waAccountId)
      messageId = res.messageId
    } else {
      const res = await wa.sendText(detail.lead.phoneE164, body, detail.conversation.waAccountId)
      messageId = res.messageId
    }
    addMessage(db, { conversationId: id, direction: 'out', author: 'human', body, mediaUrl, waMessageId: messageId, status: 'sent' }, now)
  }
  // Someone answered by hand, so the handoff is dealt with and the AI takes the lead's next
  // message again. "Ambil Alih" is how to keep the AI out of the chat.
  db.update(conversations).set({ needsHuman: false }).where(eq(conversations.id, id)).run()
  return { ok: true }
}

export { usesLinkedWhatsApp }

/** Sends manual replies queued from the Inbox through the worker's WhatsApp account. */
export async function processManualReplies(db: Db, wa: WhatsAppClient): Promise<number> {
  const pending = db
    .select({ id: messages.id, body: messages.body, mediaUrl: messages.mediaUrl, phone: leads.phoneE164, waAccountId: conversations.waAccountId })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .innerJoin(leads, eq(conversations.leadId, leads.id))
    .where(and(eq(messages.author, 'human'), eq(messages.status, 'pending')))
    .orderBy(asc(messages.id))
    .all()
  for (const m of pending) {
    try {
      if (!m.phone) throw new Error('Lead has no phone number')
      let messageId: string
      if (m.mediaUrl && wa.sendImage) {
        const res = await wa.sendImage(m.phone, m.mediaUrl, m.body === '[Foto]' ? undefined : m.body, m.waAccountId)
        messageId = res.messageId
      } else {
        const res = await wa.sendText(m.phone, m.body, m.waAccountId)
        messageId = res.messageId
      }
      db.update(messages).set({ status: 'sent', waMessageId: messageId }).where(eq(messages.id, m.id)).run()
    } catch (err) {
      console.error(`Manual reply ${m.id} failed:`, err)
      db.update(messages).set({ status: 'failed' }).where(eq(messages.id, m.id)).run()
    }
  }
  return pending.length
}