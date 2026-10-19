import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { addMessage, getOrCreateConversation } from '@/lib/conversations/repo'
import { conversations, jobs, leads, messages, optOuts } from '@/lib/db/schema'
import { processAiJobs } from '@/lib/inbound/ai-jobs'
import { testDb } from '../helpers/db'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-19T10:00:00Z')

describe('processAiJobs', () => {
  it('handles keyword opt-out without calling AI', async () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+971501234567' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    const msg = addMessage(db, {
      conversationId: conv.id,
      direction: 'in',
      author: 'lead',
      body: 'STOP messaging me please',
    }, NOW)

    db.insert(jobs).values({
      type: 'ai_reply',
      payload: { conversationId: conv.id, messageId: msg.id },
      status: 'pending',
    }).run()

    const wa = fakeWa()
    const aiCalled = false
    const fakeAi = {
      async respond() {
        throw new Error('should not be called')
      },
    }

    const res = await processAiJobs(db, wa.client, fakeAi, NOW)
    expect(res.processed).toBe(1)
    expect(wa.calls).toHaveLength(1)
    expect(wa.calls[0].to).toBe('+971501234567')

    expect(db.select().from(optOuts).where(eq(optOuts.phoneE164, '+971501234567')).all()).toHaveLength(1)
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.status).toBe('opted_out')
  })

  it('replies with AI decision and updates lead intent', async () => {
    const db = testDb()
    const lead = insertLead(db, { name: 'Acme', phoneE164: '+971501234567' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    db.update(conversations).set({ lastInboundAt: NOW }).where(eq(conversations.id, conv.id)).run()
    const msg = addMessage(db, {
      conversationId: conv.id,
      direction: 'in',
      author: 'lead',
      body: 'What is your MOQ?',
    }, NOW)

    db.insert(jobs).values({
      type: 'ai_reply',
      payload: { conversationId: conv.id, messageId: msg.id },
      status: 'pending',
    }).run()

    const wa = fakeWa()
    const fakeAi = {
      async respond() {
        return { reply: 'Our MOQ is 1 container (18 MT).', intent: 'question' as const }
      },
    }

    const res = await processAiJobs(db, wa.client, fakeAi, NOW)
    expect(res.processed).toBe(1)
    expect(wa.calls).toHaveLength(1)
    expect(wa.calls[0].body).toBe('Our MOQ is 1 container (18 MT).')

    const updatedConv = db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!
    expect(updatedConv.aiReplyCount).toBe(1)
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.intent).toBe('question')
  })

  it('flags needsHuman and sends nothing if AI fails', async () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+971501234567' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    db.update(conversations).set({ lastInboundAt: NOW }).where(eq(conversations.id, conv.id)).run()
    const msg = addMessage(db, {
      conversationId: conv.id,
      direction: 'in',
      author: 'lead',
      body: 'Hello',
    }, NOW)

    db.insert(jobs).values({
      type: 'ai_reply',
      payload: { conversationId: conv.id, messageId: msg.id },
      status: 'pending',
    }).run()

    const wa = fakeWa()
    const failingAi = {
      async respond() {
        throw new Error('AI network timeout')
      },
    }

    await processAiJobs(db, wa.client, failingAi, NOW)
    expect(wa.calls).toHaveLength(0)
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!.needsHuman).toBe(true)
  })
})