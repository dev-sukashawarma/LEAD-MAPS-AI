import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { AiResponder } from '@/lib/ai/responder'
import { listConversations } from '@/lib/conversations/repo'
import { conversations, jobs, outbox, waAccounts } from '@/lib/db/schema'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { processAiJobs } from '@/lib/inbound/ai-jobs'
import { getOutreachStatus } from '@/lib/outreach/queue'
import { startAiOutreach } from '@/lib/outreach/start'
import { processOutbox } from '@/lib/queue/outbox'
import { updateSettings } from '@/lib/settings/repo'
import { accountWithPhone, deleteWaAccount, ensureFirstAccount, listWaAccounts, usesLinkedWhatsApp } from '@/lib/wa-accounts/repo'
import type { WhatsAppClient } from '@/lib/whatsapp/client'
import { testDb } from './helpers/db'
import { insertLead } from './helpers/leads'
import { linkWhatsApp } from './helpers/wa'

const NOW = new Date('2026-10-19T06:00:00Z') // 10:00 Dubai

/** Records which number each message went out from. */
function fakeNumbers() {
  const sent: { to: string; from: number | null | undefined }[] = []
  const client: WhatsAppClient = {
    sendTemplate: async () => ({ messageId: 'tpl' }),
    sendText: async (to, _body, from) => {
      sent.push({ to, from })
      return { messageId: `wamid.${sent.length}` }
    },
  }
  return { client, sent }
}

const ai: AiResponder = {
  respond: async () => ({ reply: 'Siap Kak', intent: 'question' }),
  writeOpener: async () => 'Halo Kak',
}

describe('several WhatsApp numbers', () => {
  it('sends each first message from its chosen number, paced per number', async () => {
    const db = testDb()
    const a = linkWhatsApp(db, '+628111', 'CS 1')
    const b = linkWhatsApp(db, '+628222', 'CS 2')
    const [l1, l2, l3] = [1, 2, 3].map((i) => insertLead(db, { phoneE164: `+97150000000${i}`, timezone: 'Asia/Dubai' }))
    startAiOutreach(db, [l1.id, l2.id], 'brief untuk AI', NOW, a.id)
    startAiOutreach(db, [l3.id], 'brief untuk AI', NOW, b.id)
    const wa = fakeNumbers()

    await processOutbox(db, wa.client, NOW, ai)
    await processOutbox(db, wa.client, NOW, ai) // CS 1 waits its delay, CS 2 is free
    await processOutbox(db, wa.client, NOW, ai) // both wait
    expect(wa.sent).toEqual([
      { to: l1.phoneE164, from: a.id },
      { to: l3.phoneE164, from: b.id },
    ])
    expect(db.select().from(conversations).all().map((c) => [c.leadId, c.waAccountId])).toEqual([
      [l1.id, a.id],
      [l3.id, b.id],
    ])
    // Each number adds its own daily cap.
    updateSettings(db, { dailyCap: 20 })
    expect(getOutreachStatus(db, NOW).dailyCap).toBe(40)
  })

  it('holds messages for a number that is offline and sends unassigned ones from the first connected number', async () => {
    const db = testDb()
    const a = linkWhatsApp(db, '+628111')
    const offline = linkWhatsApp(db, '+628222')
    db.update(waAccounts).set({ status: 'disconnected' }).where(eq(waAccounts.id, offline.id)).run()
    const l1 = insertLead(db, { phoneE164: '+971500000001', timezone: 'Asia/Dubai' })
    const l2 = insertLead(db, { phoneE164: '+971500000002', timezone: 'Asia/Dubai' })
    startAiOutreach(db, [l1.id], 'brief untuk AI', NOW, offline.id)
    startAiOutreach(db, [l2.id], 'brief untuk AI', NOW)
    const wa = fakeNumbers()

    await processOutbox(db, wa.client, NOW, ai)
    expect(wa.sent).toEqual([{ to: l2.phoneE164, from: a.id }])
    expect(db.select().from(outbox).where(eq(outbox.leadId, l1.id)).get()!.status).toBe('pending')
  })

  it('answers a lead only on the number that opened the chat', async () => {
    const db = testDb()
    const a = linkWhatsApp(db, '+628111')
    const b = linkWhatsApp(db, '+628222')
    const lead = insertLead(db, { phoneE164: '+6281234500000', timezone: 'Asia/Dubai' })
    startAiOutreach(db, [lead.id], 'brief untuk AI', NOW, b.id)
    await processOutbox(db, fakeNumbers().client, NOW, ai)
    const conv = db.select().from(conversations).where(eq(conversations.leadId, lead.id)).get()!
    expect(conv).toMatchObject({ waAccountId: b.id, waFromPhone: '+628222' })

    // The same person writing to our other number (a personal chat) is not part of the AI chat.
    await handleWaEvents(db, [{ kind: 'message', from: '6281234500000', waMessageId: 'in0', body: 'Pak, besok ketemu?', timestamp: NOW.getTime(), accountId: a.id }], NOW)
    expect(db.select().from(jobs).all()).toHaveLength(0)

    await handleWaEvents(db, [{ kind: 'message', from: '6281234500000', waMessageId: 'in1', body: 'Halo, ini jual apa?', timestamp: NOW.getTime(), accountId: b.id }], NOW)
    expect(db.select().from(jobs).all()).toHaveLength(1)

    const wa = fakeNumbers()
    await processAiJobs(db, wa.client, ai, new Date(NOW.getTime() + 60_000))
    expect(wa.sent).toEqual([{ to: '+6281234500000', from: b.id }])
    expect(listConversations(db)[0].waAccountName).toBe('+628222')
  })

  it('leaves a chat behind when its number is replaced by another phone', async () => {
    const db = testDb()
    const a = linkWhatsApp(db, '+628111')
    const lead = insertLead(db, { phoneE164: '+6281234500000', timezone: 'Asia/Dubai' })
    startAiOutreach(db, [lead.id], 'brief untuk AI', NOW, a.id)
    await processOutbox(db, fakeNumbers().client, NOW, ai)
    // Another phone is scanned into the same slot; the lead now chats that person privately.
    db.update(waAccounts).set({ phone: '+628999' }).where(eq(waAccounts.id, a.id)).run()
    await handleWaEvents(db, [{ kind: 'message', from: '6281234500000', waMessageId: 'priv', body: 'Pak, besok ketemu?', timestamp: NOW.getTime(), accountId: a.id }], NOW)
    expect(db.select().from(jobs).all()).toHaveLength(0)
  })

  it('keeps one number to scan, finds our own numbers and moves chats off a removed number', () => {
    const db = testDb()
    ensureFirstAccount(db, '/app/storage/wa-session')
    ensureFirstAccount(db, '/app/storage/wa-session')
    expect(listWaAccounts(db)).toMatchObject([{ sessionDir: 'wa-session', status: 'disconnected' }])
    expect(usesLinkedWhatsApp(db)).toBe(false)

    const b = linkWhatsApp(db, '+6285717054445')
    expect(usesLinkedWhatsApp(db)).toBe(true)
    expect(accountWithPhone(db, '0857-1705-4445'.replace(/^0/, '+62'))?.id).toBe(b.id)
    const lead = insertLead(db)
    db.insert(conversations).values({ leadId: lead.id, waAccountId: b.id }).run()
    expect(deleteWaAccount(db, b.id)).toBe(true)
    expect(db.select().from(conversations).get()!.waAccountId).toBeNull()
    expect(listConversations(db)[0].waAccountName).toBeNull() // one number left: no badge
  })
})
