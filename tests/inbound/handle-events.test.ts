import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createCampaign } from '@/lib/campaigns/repo'
import { conversations, jobs, messages, outbox } from '@/lib/db/schema'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-19T10:00:00Z')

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

    expect(db.select().from(outbox).where(eq(outbox.waMessageId, 'wamid.out1')).get()!.status).toBe('delivered')
  })

  it('records inbound message, updates conversation lastInboundAt, and creates ai_reply job', async () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+971501234567' })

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

    const msgs = db.select().from(messages).where(eq(messages.conversationId, conv.id)).all()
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
    insertLead(db, { phoneE164: '+971501234567' })

    const ev = {
      kind: 'message' as const,
      from: '971501234567',
      waMessageId: 'wamid.in1',
      body: 'Hello',
      timestamp: NOW.getTime(),
    }

    await handleWaEvents(db, [ev], NOW)
    await handleWaEvents(db, [ev], NOW)

    expect(db.select().from(messages).all()).toHaveLength(1)
    expect(db.select().from(jobs).all()).toHaveLength(1)
  })
})