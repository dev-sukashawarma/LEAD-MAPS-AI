import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { AiResponder } from '@/lib/ai/responder'
import { addMessage, getOrCreateConversation, listConversations } from '@/lib/conversations/repo'
import { conversations, jobs, outbox } from '@/lib/db/schema'
import { processAiJobs } from '@/lib/inbound/ai-jobs'
import { startAiOutreach } from '@/lib/outreach/start'
import { processOutbox } from '@/lib/queue/outbox'
import { updateSettings } from '@/lib/settings/repo'
import { testDb } from './helpers/db'
import { fakeWa } from './helpers/fakes'
import { insertLead } from './helpers/leads'

const NOW = new Date('2026-10-19T06:00:00Z') // 10:00 Dubai
const LATER = new Date(NOW.getTime() + 60_000)

const ai: AiResponder = {
  respond: async () => ({ reply: 'Siap Kak', intent: 'question' }),
  writeOpener: async () => 'Halo Kak',
}

describe('AI master switch', () => {
  it('sends no first message while stopped and keeps the queue', async () => {
    const db = testDb()
    const lead = insertLead(db, { timezone: 'Asia/Dubai' })
    startAiOutreach(db, [lead.id], 'brief untuk AI', NOW)
    updateSettings(db, { aiStopped: true })
    const wa = fakeWa()
    expect((await processOutbox(db, wa.client, NOW, ai)).processed).toBe(false)
    expect(wa.calls).toHaveLength(0)
    expect(db.select().from(outbox).get()!.status).toBe('pending')

    updateSettings(db, { aiStopped: false })
    expect((await processOutbox(db, wa.client, NOW, ai)).processed).toBe(true)
  })

  it('does not answer leads while stopped; their chats wait for a person', async () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+6281234500000' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    db.update(conversations).set({ lastInboundAt: NOW }).where(eq(conversations.id, conv.id)).run()
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Halo, ini apa?' }, NOW)
    db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id }, status: 'pending' }).run()
    updateSettings(db, { aiStopped: true })

    const wa = fakeWa()
    await processAiJobs(db, wa.client, ai, LATER)
    expect(wa.calls).toHaveLength(0)
    expect(listConversations(db)[0].needsReply).toBe(true)
  })
})
