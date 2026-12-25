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
  sendManualReply,
  setConversationMode,
} from '@/lib/conversations/repo'
import { conversations, jobs, leads, messages } from '@/lib/db/schema'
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

    const early = await sendManualReply(db, wa.client, conv.id, 'Hi', NOW)
    expect(wa.calls).toEqual([])
    expect(early).toEqual({
      ok: false,
      error: expect.stringContaining('Di luar jendela 24 jam'),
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

describe('sendManualReply', () => {
  /** A chat on our second number whose lead wrote an hour ago. */
  function chat() {
    const db = testDb()
    linkWhatsApp(db, '+628111')
    const account = linkWhatsApp(db, '+628222')
    const lead = insertLead(db)
    const conv = getOrCreateConversation(db, lead.id, NOW)
    db.update(conversations).set({ lastInboundAt: new Date(NOW.getTime() - HOUR), waAccountId: account.id, needsHuman: true }).run()
    return { db, lead, account, id: conv.id, state: () => getConversationDetail(db, conv.id, NOW)! }
  }

  it('sends at once from the number the chat is on and ends the handoff', async () => {
    const { db, lead, account, id, state } = chat()
    const wa = fakeWa()
    expect(await sendManualReply(db, wa.client, id, 'Halo Kak', NOW)).toEqual({ ok: true })
    expect(wa.calls).toEqual([{ kind: 'text', to: lead.phoneE164, body: 'Halo Kak', from: account.id }])
    expect(state().messages.at(-1)).toMatchObject({ author: 'human', status: 'sent', waMessageId: 'wamid.out1' })
    expect(state().conversation.needsHuman).toBe(false)
  })

  it('sends a photo with its caption, and without one when only a photo was picked', async () => {
    const { db, id, state } = chat()
    const wa = fakeWa()
    await sendManualReply(db, wa.client, id, 'Ini modelnya', NOW, '/api/media/uploads/a.jpg')
    await sendManualReply(db, wa.client, id, '[Foto]', NOW, '/api/media/uploads/b.jpg')
    expect(wa.calls).toMatchObject([
      { kind: 'image', image: '/api/media/uploads/a.jpg', caption: 'Ini modelnya' },
      { kind: 'image', image: '/api/media/uploads/b.jpg', caption: undefined },
    ])
    expect(state().messages.at(-1)).toMatchObject({ body: '[Foto]', mediaUrl: '/api/media/uploads/b.jpg' })
  })

  it('says what went wrong and records nothing when sending fails or WhatsApp is not connected', async () => {
    const { db, id, state } = chat()
    const wa = fakeWa(() => new Error('Saldo tidak cukup'))
    expect(await sendManualReply(db, wa.client, id, 'Halo', NOW)).toEqual({ ok: false, error: 'Gagal terkirim: Saldo tidak cukup' })
    expect(await sendManualReply(db, null, id, 'Halo', NOW)).toEqual({ ok: false, error: expect.stringContaining('belum terhubung') })
    expect(state().messages).toEqual([])
    expect(state().conversation.needsHuman).toBe(true)
  })

  it('refuses leads that opted out', async () => {
    const { db, lead, id } = chat()
    db.update(leads).set({ status: 'opted_out' }).where(eq(leads.id, lead.id)).run()
    const wa = fakeWa()
    expect(await sendManualReply(db, wa.client, id, 'Halo', NOW)).toMatchObject({ ok: false })
    expect(wa.calls).toEqual([])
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
    db.update(conversations).set({ lastInboundAt: NOW }).run()
    const job = db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id }, status: 'pending' }).returning().get()
    expect(listConversations(db, NOW)[0].needsReply).toBe(false)

    db.update(jobs).set({ status: 'done' }).where(eq(jobs.id, job.id)).run()
    expect(listConversations(db, NOW)[0]).toMatchObject({ needsReply: true, missed: false })
    expect(getConversationDetail(db, conv.id, NOW)!.needsReply).toBe(true)

    // After 24 hours nobody can answer any more: no red badge, no alert, but still marked as missed.
    const nextDay = new Date(NOW.getTime() + 25 * HOUR)
    expect(listConversations(db, nextDay)[0]).toMatchObject({ needsReply: false, missed: true })
    expect(getConversationDetail(db, conv.id, nextDay)!.needsReply).toBe(false)

    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'human', body: 'Customer Service' }, NOW)
    expect(listConversations(db, NOW)[0].needsReply).toBe(false)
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
