import { asc, desc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  conversations,
  leads,
  messages,
  type Conversation,
  type Lead,
  type Message,
} from '@/lib/db/schema'
import type { WhatsAppClient } from '@/lib/whatsapp/client'

export const REPLY_WINDOW_MS = 24 * 60 * 60_000

export type NewMessage = {
  conversationId: number
  direction: 'in' | 'out'
  author: 'lead' | 'ai' | 'human' | 'template'
  body: string
  waMessageId?: string | null
  status?: string | null
}

export type ConversationListItem = Conversation & {
  leadName: string
  leadPhone: string | null
  intent: string | null
  optedOut: boolean
  lastMessage: string | null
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

export function setConversationMode(db: Db, id: number, mode: 'ai' | 'human'): void {
  db.update(conversations)
    .set(mode === 'ai' ? { mode, needsHuman: false } : { mode })
    .where(eq(conversations.id, id))
    .run()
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
  return rows.map(({ conversation, lead }) => {
    const last = db
      .select({ body: messages.body })
      .from(messages)
      .where(eq(messages.conversationId, conversation.id))
      .orderBy(desc(messages.id))
      .get()
    return {
      ...conversation,
      leadName: lead.name,
      leadPhone: lead.phoneE164,
      intent: lead.intent,
      optedOut: lead.status === 'opted_out',
      lastMessage: last?.body ?? null,
    }
  })
}

export function getConversationDetail(
  db: Db,
  id: number,
  now: Date = new Date(),
): { conversation: Conversation; lead: Lead; messages: Message[]; canReply: boolean } | null {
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
    canReply: row.lead.status === 'active' && isWithinReplyWindow(row.conversation, now),
  }
}

export async function sendManualReply(
  db: Db,
  wa: WhatsAppClient,
  id: number,
  body: string,
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  const detail = getConversationDetail(db, id, now)
  if (!detail) return { ok: false, error: 'Percakapan tidak ditemukan' }
  if (!detail.lead.phoneE164) return { ok: false, error: 'Lead tidak punya nomor' }
  if (!detail.canReply) {
    return { ok: false, error: 'Di luar jendela 24 jam: hanya template yang boleh dikirim' }
  }
  const { messageId } = await wa.sendText(detail.lead.phoneE164, body)
  addMessage(db, { conversationId: id, direction: 'out', author: 'human', body, waMessageId: messageId, status: 'sent' }, now)
  setConversationMode(db, id, 'human')
  return { ok: true }
}