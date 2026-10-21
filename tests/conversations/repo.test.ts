import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  addMessage,
  deleteConversation,
  flagNeedsHuman,
  getConversationDetail,
  getOrCreateConversation,
  isWithinReplyWindow,
  listConversations,
  waitingForHuman,
  processManualReplies,
  sendManualReply,
  setConversationMode,
} from '@/lib/conversations/repo'
import { conversations, jobs, leads, messages } from '@/lib/db/schema'
import { updateSettings } from '@/lib/settings/repo'
import { testDb } from '../helpers/db'
import { linkWhatsApp } from '../helpers/wa'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-19T08:00:00Z')
const HOUR = 60 * 60_000

describe('conversations', () => {
  it('creates one conversation per lead', () => {
    const db = testDb()
    const lead = insertLead(db)
    const a = getOrCreateConversation(db, lead.id, NOW)
    const b = getOrCreateConversation(db, lead.id, NOW)
    expect(a.id).toBe(b.id)
    expect(a).toMatchObject({ mode: 'ai', needsHuman: false, aiReplyCount: 0, lastInboundAt: null })
  })

  it('adds messages and lists conversations with the last message', () => {
    const db = testDb()
    const lead = insertLead(db, { name: 'Acme', intent: 'interested' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'template', body: 'Hello Acme' }, NOW)
    const later = new Date(NOW.getTime() + HOUR)
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Price?', waMessageId: 'wamid.in1' }, later)
    expect(msg).toMatchObject({ body: 'Price?', waMessageId: 'wamid.in1' })
    expect(listConversations(db)[0]).toMatchObject({
      id: conv.id,
      leadName: 'Acme',
      leadPhone: lead.phoneE164,
      intent: 'interested',
      optedOut: false,
      lastMessage: 'Price?',
      updatedAt: later,
    })
  })

  it('switches modes and flags human handoff', () => {
    const db = testDb()
    const conv = getOrCreateConversation(db, insertLead(db).id, NOW)
    flagNeedsHuman(db, conv.id)
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!.needsHuman).toBe(true)
    setConversationMode(db, conv.id, 'human')
    setConversationMode(db, conv.id, 'ai')
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()).toMatchObject({
      mode: 'ai',
      needsHuman: false,
    })
  })

  it('computes the 24h reply window', () => {
    expect(isWithinReplyWindow({ lastInboundAt: null }, NOW)).toBe(false)
    expect(isWithinReplyWindow({ lastInboundAt: new Date(NOW.getTime() - 23 * HOUR) }, NOW)).toBe(true)
    expect(isWithinReplyWindow({ lastInboundAt: new Date(NOW.getTime() - 25 * HOUR) }, NOW)).toBe(false)
  })

  it('sends a manual reply only inside the window', async () => {
    const db = testDb()
    const lead = insertLead(db)
    const conv = getOrCreateConversation(db, lead.id, NOW)
    const wa = fakeWa()

    expect(await sendManualReply(db, wa.client, conv.id, 'Hi', NOW)).toEqual({
      ok: false,
      error: 'Di luar jendela 24 jam: hanya template yang boleh dikirim',
    })

    db.update(conversations).set({ lastInboundAt: new Date(NOW.getTime() - HOUR) }).where(eq(conversations.id, conv.id)).run()
    expect(await sendManualReply(db, wa.client, conv.id, 'Hi there', NOW)).toEqual({ ok: true })
    expect(wa.calls).toEqual([{ kind: 'text', to: lead.phoneE164, body: 'Hi there' }])
    const detail = getConversationDetail(db, conv.id, NOW)!
    expect(detail.conversation.mode).toBe('ai')
    expect(detail.canReply).toBe(true)
    expect(detail.messages.at(-1)).toMatchObject({ author: 'human', body: 'Hi there', waMessageId: 'wamid.out1' })
  })
})
describe('manual replies with the QR-linked WhatsApp', () => {
  it('queues the reply for the worker, with no 24h window, and the worker sends it', async () => {
    const db = testDb()
    linkWhatsApp(db)
    const lead = insertLead(db)
    const conv = getOrCreateConversation(db, lead.id, NOW)
    const web = fakeWa()

    expect(getConversationDetail(db, conv.id, NOW)!.canReply).toBe(true)
    expect(await sendManualReply(db, web.client, conv.id, 'Halo Kak', NOW)).toEqual({ ok: true })
    expect(web.calls).toEqual([])
    expect(getConversationDetail(db, conv.id, NOW)!.messages.at(-1)).toMatchObject({ author: 'human', status: 'pending' })

    const worker = fakeWa()
    expect(await processManualReplies(db, worker.client)).toBe(1)
    expect(worker.calls).toEqual([{ kind: 'text', to: lead.phoneE164, body: 'Halo Kak' }])
    expect(getConversationDetail(db, conv.id, NOW)!.messages.at(-1)).toMatchObject({ status: 'sent', waMessageId: 'wamid.out1' })
    expect(await processManualReplies(db, worker.client)).toBe(0)
  })
})

describe('needs a human reply', () => {
  it('is true while the lead waits and no AI reply is on its way', () => {
    expect(waitingForHuman(false, 'in', false)).toBe(true)
    expect(waitingForHuman(false, 'in', true)).toBe(false)
    expect(waitingForHuman(false, 'out', false)).toBe(false)
    expect(waitingForHuman(false, undefined, false)).toBe(false)
    // A handoff stays flagged even after the AI's holding reply.
    expect(waitingForHuman(true, 'out', false)).toBe(true)
  })

  it('shows once the AI has passed on the message, until someone replies', () => {
    const db = testDb()
    const lead = insertLead(db)
    const conv = getOrCreateConversation(db, lead.id, NOW)
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Welcome! Please choose: [Reservation] [Customer Service]' }, NOW)
    const job = db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id }, status: 'pending' }).returning().get()
    expect(listConversations(db)[0].needsReply).toBe(false)

    db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
    expect(listConversations(db)[0].needsReply).toBe(true)
    expect(getConversationDetail(db, conv.id, NOW)!.needsReply).toBe(true)

    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'human', body: 'Customer Service' }, NOW)
    expect(listConversations(db)[0].needsReply).toBe(false)
  })
})

describe('deleteConversation', () => {
  it('removes the chat, its messages and pending AI jobs but keeps the lead', () => {
    const db = testDb()
    const lead = insertLead(db, { waStatus: 'contacted' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Halo' }, NOW)
    db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id }, status: 'pending' }).run()

    expect(deleteConversation(db, conv.id)).toBe(true)
    expect(listConversations(db)).toEqual([])
    expect(db.select().from(messages).all()).toEqual([])
    expect(db.select().from(jobs).all()).toEqual([])
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.waStatus).toBe('contacted')
    expect(deleteConversation(db, conv.id)).toBe(false)
  })
})
