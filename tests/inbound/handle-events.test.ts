import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createCampaign } from '@/lib/campaigns/repo'
import { conversations, jobs, messages, outbox } from '@/lib/db/schema'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-19T10:00:00Z')

/** A chat the app opened: its first message to the lead. */
function openChat(db: ReturnType<typeof testDb>, leadId: number, extra: Partial<typeof conversations.$inferInsert> = {}) {
  const conv = db.insert(conversations).values({ leadId, updatedAt: NOW, ...extra }).returning().get()
  db.insert(messages).values({ conversationId: conv.id, direction: 'out', author: 'ai', body: 'Halo Kak', waMessageId: `open-${leadId}`, createdAt: NOW }).run()
  return conv
}

describe('handleWaEvents', () => {
  it('updates message and outbox status from status event', async () => {
    const db = testDb()
    const lead = insertLead(db)
    createCampaign(db, {
      name: 'C',
      templateName: 't',
      templateLang: 'en',
      variables: [],
      leadIds: [lead.id],
    }, NOW)

    db.update(outbox)
      .set({ waMessageId: 'wamid.out1' })
      .where(eq(outbox.leadId, lead.id))
      .run()

    await handleWaEvents(db, [
      { kind: 'status', waMessageId: 'wamid.out1', status: 'delivered' },
    ], NOW)

    expect(db.select().from(outbox).where(eq(outbox.waMessageId, 'wamid.out1')).get()!.status).toBe('sent')
  })

  it('records inbound message, updates conversation lastInboundAt, and creates ai_reply job', async () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+971501234567' })
    openChat(db, lead.id)

    const res = await handleWaEvents(db, [
      {
        kind: 'message',
        from: '971501234567',
        waMessageId: 'wamid.in1',
        body: 'Hello, what is your price?',
        timestamp: NOW.getTime(),
      },
    ], NOW)

    expect(res.processed).toBe(1)

    const conv = db.select().from(conversations).where(eq(conversations.leadId, lead.id)).get()!
    expect(conv.lastInboundAt?.getTime()).toBe(NOW.getTime())

    const msgs = db.select().from(messages).where(and(eq(messages.conversationId, conv.id), eq(messages.direction, 'in'))).all()
    expect(msgs).toHaveLength(1)
    expect(msgs[0]).toMatchObject({
      direction: 'in',
      author: 'lead',
      body: 'Hello, what is your price?',
      waMessageId: 'wamid.in1',
    })

    const pendingJobs = db.select().from(jobs).where(eq(jobs.type, 'ai_reply')).all()
    expect(pendingJobs).toHaveLength(1)
    expect(pendingJobs[0].payload).toEqual({ conversationId: conv.id, messageId: msgs[0].id })
  })

  it('is idempotent for duplicated message ids', async () => {
    const db = testDb()
    openChat(db, insertLead(db, { phoneE164: '+971501234567' }).id)

    const ev = {
      kind: 'message' as const,
      from: '971501234567',
      waMessageId: 'wamid.in1',
      body: 'Hello',
      timestamp: NOW.getTime(),
    }

    await handleWaEvents(db, [ev], NOW)
    await handleWaEvents(db, [ev], NOW)

    expect(db.select().from(messages).all()).toHaveLength(2) // the opener and one reply
    expect(db.select().from(jobs).all()).toHaveLength(1)
  })

  it('ignores a chat that started with the contact writing first', async () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+971501234567' })
    const conv = db.insert(conversations).values({ leadId: lead.id, updatedAt: NOW }).returning().get()
    db.insert(messages).values({ conversationId: conv.id, direction: 'in', author: 'lead', body: 'Pak, besok ketemu?', createdAt: NOW }).run()
    db.insert(messages).values({ conversationId: conv.id, direction: 'out', author: 'ai', body: 'Siap Kak', createdAt: NOW }).run()
    const res = await handleWaEvents(db, [{ kind: 'message', from: '971501234567', waMessageId: 'wamid.y', body: 'Oke', timestamp: NOW.getTime() }], NOW)
    expect(res.processed).toBe(0)
    expect(db.select().from(jobs).all()).toHaveLength(0)
  })

  it('ignores leads the app never wrote to', async () => {
    const db = testDb()
    insertLead(db, { phoneE164: '+971501234567' })
    const res = await handleWaEvents(db, [{ kind: 'message', from: '971501234567', waMessageId: 'wamid.x', body: 'Halo', timestamp: NOW.getTime() }], NOW)
    expect(res.processed).toBe(0)
    expect(db.select().from(conversations).all()).toHaveLength(0)
    expect(db.select().from(jobs).all()).toHaveLength(0)
  })
})
describe('handleWaEvents own messages', () => {
  it('records a message typed on the phone in an AI chat and ends the handoff', async () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+6285710303705' })
    const conv = openChat(db, lead.id, { needsHuman: true })
    const res = await handleWaEvents(
      db,
      [{ kind: 'own_message', to: '6285710303705', waMessageId: 'OWN1', body: '[Foto] Ini untuk model nya ka', timestamp: NOW.getTime() }],
      NOW,
    )
    expect(res.processed).toBe(1)
    expect(db.select().from(messages).where(eq(messages.author, 'human')).all()).toMatchObject([{ direction: 'out', body: '[Foto] Ini untuk model nya ka', status: 'sent' }])
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!.needsHuman).toBe(false)
    expect(db.select().from(jobs).all()).toEqual([]) // nothing for the AI to answer
  })

  it('skips messages the app already recorded and chats the AI is not part of', async () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+6285710303705' })
    const conv = db.insert(conversations).values({ leadId: lead.id, needsHuman: true, updatedAt: NOW }).returning().get()
    db.insert(messages).values({ conversationId: conv.id, direction: 'out', author: 'ai', body: 'Halo', waMessageId: 'APP1', createdAt: NOW }).run()
    const res = await handleWaEvents(
      db,
      [
        { kind: 'own_message', to: '6285710303705', waMessageId: 'APP1', body: 'Halo', timestamp: NOW.getTime() },
        { kind: 'own_message', to: '6281111111111', waMessageId: 'PRIV1', body: 'chat pribadi', timestamp: NOW.getTime() },
      ],
      NOW,
    )
    expect(res.processed).toBe(0)
    expect(db.select().from(messages).all()).toHaveLength(1)
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!.needsHuman).toBe(true)
  })
})
