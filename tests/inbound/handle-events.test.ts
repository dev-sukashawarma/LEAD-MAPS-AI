import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { conversations, jobs, leads, messages, optOuts, outbox } from '@/lib/db/schema'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { getSettings } from '@/lib/settings/repo'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'
import { startBatch } from '../helpers/outreach'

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
    startBatch(db, [lead.id], NOW)
    db.update(outbox).set({ waMessageId: 'wamid.out1' }).where(eq(outbox.leadId, lead.id)).run()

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

describe('handleWaEvents delivery statuses', () => {
  /** A first message that SendWia accepted. */
  function accepted() {
    const db = testDb()
    const lead = insertLead(db)
    startBatch(db, [lead.id], NOW)
    db.update(leads).set({ waStatus: 'contacted' }).run()
    const conv = db.insert(conversations).values({ leadId: lead.id, updatedAt: NOW }).returning().get()
    db.insert(messages).values({ conversationId: conv.id, direction: 'out', author: 'template', body: 'Halo', waMessageId: 'w1', status: 'sent', createdAt: NOW }).run()
    db.update(outbox).set({ status: 'sent', waMessageId: 'w1', sentAt: NOW }).run()
    const report = (status: 'sent' | 'delivered' | 'read' | 'failed', extra: { error?: string; errorCode?: number } = {}) =>
      handleWaEvents(db, [{ kind: 'status', waMessageId: 'w1', status, ...extra }], NOW).then((r) => r.processed)
    const state = () => ({ message: db.select().from(messages).get()!.status, outbox: db.select().from(outbox).get()! })
    return { db, lead, report, state }
  }

  it('never goes back, whatever order the updates arrive in', async () => {
    const { report, state } = accepted()
    expect(await report('read')).toBe(1)
    expect(await report('delivered')).toBe(0)
    expect(await report('sent')).toBe(0)
    expect(await report('read')).toBe(0)
    expect(await report('failed', { errorCode: 131026 })).toBe(0)
    expect(state()).toMatchObject({ message: 'read', outbox: { status: 'sent', lastError: null } })
  })

  it('records a refusal by Meta that comes after the message was accepted, once', async () => {
    const { db, lead, report, state } = accepted()
    expect(await report('failed', { error: 'Nomor tidak terdaftar', errorCode: 131026 })).toBe(1)
    expect(state()).toMatchObject({ message: 'failed', outbox: { status: 'failed', lastError: 'Nomor tidak terdaftar (Meta 131026)' } })
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.waStatus).toBe('invalid')
    expect(getSettings(db).globalPause).toBe(false)
    expect(await report('failed', { errorCode: 131026 })).toBe(0)
    expect(await report('delivered')).toBe(0)
  })

  it('pauses sending when Meta refuses for a reason every message shares', async () => {
    const { db, lead, report } = accepted()
    await report('failed', { error: 'Metode pembayaran belum dipasang', errorCode: 131042 })
    expect(getSettings(db)).toMatchObject({ globalPause: true, pauseReason: 'Metode pembayaran belum dipasang (Meta 131042)' })
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.waStatus).toBe('contacted')
  })

  it('ignores a status of a message that is not ours', async () => {
    const db = testDb()
    expect((await handleWaEvents(db, [{ kind: 'status', waMessageId: 'other-app', status: 'failed', errorCode: 131042 }], NOW)).processed).toBe(0)
    expect(getSettings(db).globalPause).toBe(false)
  })
})

describe('handleWaEvents opt-outs and photos', () => {
  it('opts a lead out once when SendWia reports STOP, and ignores strangers', async () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+6281234500000' })
    const stop = { kind: 'opt_out' as const, phone: '6281234500000' }
    expect((await handleWaEvents(db, [stop, stop, { kind: 'opt_out', phone: '6289999' }], NOW)).processed).toBe(1)
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.status).toBe('opted_out')
    expect(db.select().from(optOuts).all()).toMatchObject([{ phoneE164: '+6281234500000', reason: 'sendwia_stop' }])
  })

  it('keeps the photo address and the newest time when messages arrive out of order', async () => {
    const db = testDb()
    openChat(db, insertLead(db, { phoneE164: '+6281234500000' }).id)
    const at = (id: string, ms: number, mediaUrl?: string) => ({ kind: 'message' as const, from: '6281234500000', waMessageId: id, body: id, timestamp: NOW.getTime() + ms, mediaUrl })
    await handleWaEvents(db, [at('late', 60_000, 'https://media.sendwia.com/a.jpg')], NOW)
    await handleWaEvents(db, [at('early', 1000)], NOW)
    expect(db.select().from(conversations).get()!.lastInboundAt).toEqual(new Date(NOW.getTime() + 60_000))
    expect(db.select().from(messages).where(eq(messages.waMessageId, 'late')).get()!.mediaUrl).toBe('https://media.sendwia.com/a.jpg')
  })
})
