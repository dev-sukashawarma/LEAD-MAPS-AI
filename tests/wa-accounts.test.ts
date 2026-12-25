import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { AiResponder } from '@/lib/ai/responder'
import { listConversations } from '@/lib/conversations/repo'
import { conversations, jobs, outbox, waAccounts, leads } from '@/lib/db/schema'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { processAiJobs } from '@/lib/inbound/ai-jobs'
import { getOutreachStatus } from '@/lib/outreach/queue'
import { processOutbox } from '@/lib/queue/outbox'
import { chosenSenders } from '@/lib/sendwia/senders'
import { updateSettings } from '@/lib/settings/repo'
import { accountView, accountWithPhone, deleteWaAccount } from '@/lib/wa-accounts/repo'
import { testDb } from './helpers/db'
import { fakeWa } from './helpers/fakes'
import { insertLead } from './helpers/leads'
import { startBatch } from './helpers/outreach'
import { linkWhatsApp } from './helpers/wa'

const NOW = new Date('2026-10-19T06:00:00Z') // 10:00 Dubai

const ai: AiResponder = { respond: async () => ({ reply: 'Siap Kak', intent: 'question' }) }

/** Which number each message went out from. */
const route = (wa: ReturnType<typeof fakeWa>) => wa.calls.map((c) => ({ to: c.to, from: c.from }))

describe('several WhatsApp numbers', () => {
  it('sends each first message from its chosen number, paced per number', async () => {
    const db = testDb()
    const a = linkWhatsApp(db, '+628111', 'CS 1')
    const b = linkWhatsApp(db, '+628222', 'CS 2')
    const [l1, l2, l3] = [1, 2, 3].map((i) => insertLead(db, { phoneE164: `+97150000000${i}`, timezone: 'Asia/Dubai' }))
    startBatch(db, [l1.id, l2.id], NOW, { waAccountIds: [a.id] })
    startBatch(db, [l3.id], NOW, { waAccountIds: [b.id] })
    const wa = fakeWa()

    await processOutbox(db, wa.client, NOW)
    await processOutbox(db, wa.client, NOW) // CS 1 waits its delay, CS 2 is free
    await processOutbox(db, wa.client, NOW) // both wait
    expect(route(wa)).toEqual([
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
    const offline = linkWhatsApp(db, '+628222', null, { status: 'disconnected' })
    const l1 = insertLead(db, { phoneE164: '+971500000001', timezone: 'Asia/Dubai' })
    const l2 = insertLead(db, { phoneE164: '+971500000002', timezone: 'Asia/Dubai' })
    startBatch(db, [l1.id], NOW, { waAccountIds: [offline.id] })
    startBatch(db, [l2.id], NOW)
    const wa = fakeWa()

    await processOutbox(db, wa.client, NOW)
    expect(route(wa)).toEqual([{ to: l2.phoneE164, from: a.id }])
    expect(db.select().from(outbox).where(eq(outbox.leadId, l1.id)).get()!.status).toBe('pending')
  })

  it('answers a lead only on the number that opened the chat', async () => {
    const db = testDb()
    const a = linkWhatsApp(db, '+628111')
    const b = linkWhatsApp(db, '+628222')
    const lead = insertLead(db, { phoneE164: '+6281234500000', timezone: 'Asia/Dubai' })
    startBatch(db, [lead.id], NOW, { waAccountIds: [b.id] })
    await processOutbox(db, fakeWa().client, NOW)
    const conv = db.select().from(conversations).where(eq(conversations.leadId, lead.id)).get()!
    expect(conv).toMatchObject({ waAccountId: b.id, waFromPhone: '+628222' })

    // The same person writing to our other number (a personal chat) is not part of the AI chat.
    await handleWaEvents(db, [{ kind: 'message', from: '6281234500000', waMessageId: 'in0', body: 'Pak, besok ketemu?', timestamp: NOW.getTime(), accountId: a.id }], NOW)
    expect(db.select().from(jobs).all()).toHaveLength(0)

    await handleWaEvents(db, [{ kind: 'message', from: '6281234500000', waMessageId: 'in1', body: 'Halo, ini jual apa?', timestamp: NOW.getTime(), accountId: b.id }], NOW)
    expect(db.select().from(jobs).all()).toHaveLength(1)

    const wa = fakeWa()
    await processAiJobs(db, wa.client, ai, new Date(NOW.getTime() + 60_000))
    expect(route(wa)).toEqual([{ to: '+6281234500000', from: b.id }])
    expect(listConversations(db)[0].waAccountName).toBe('+628222')
  })

  it('leaves a chat behind when its number is replaced by another phone', async () => {
    const db = testDb()
    const a = linkWhatsApp(db, '+628111')
    const lead = insertLead(db, { phoneE164: '+6281234500000', timezone: 'Asia/Dubai' })
    startBatch(db, [lead.id], NOW, { waAccountIds: [a.id] })
    await processOutbox(db, fakeWa().client, NOW)
    // SendWia now has another phone behind the same account; the lead writes to that person.
    db.update(waAccounts).set({ phone: '+628999' }).where(eq(waAccounts.id, a.id)).run()
    await handleWaEvents(db, [{ kind: 'message', from: '6281234500000', waMessageId: 'priv', body: 'Pak, besok ketemu?', timestamp: NOW.getTime(), accountId: a.id }], NOW)
    expect(db.select().from(jobs).all()).toHaveLength(0)
  })

  it('finds our own numbers; removing one frees its chats and puts its queued leads back in the list', () => {
    const db = testDb()
    linkWhatsApp(db, '+628111')
    const b = linkWhatsApp(db, '+6285717054445')
    expect(accountWithPhone(db, '62 857-1705-4445')?.id).toBe(b.id)
    expect(accountWithPhone(db, '')).toBeUndefined()
    const lead = insertLead(db)
    startBatch(db, [lead.id], NOW, { waAccountIds: [b.id] })
    db.insert(conversations).values({ leadId: lead.id, waAccountId: b.id }).run()

    expect(deleteWaAccount(db, b.id)).toBe(true)
    expect(deleteWaAccount(db, b.id)).toBe(false)
    expect(db.select().from(conversations).get()!.waAccountId).toBeNull()
    // Never sent from another number instead.
    expect(db.select().from(outbox).all()).toHaveLength(0)
    expect(db.select().from(leads).get()!.waStatus).toBe('new')
    expect(listConversations(db)[0].waAccountName).toBeNull() // one number left: no badge
  })

  it('answers from the number the lead wrote to after that number was removed and added again', async () => {
    const db = testDb()
    linkWhatsApp(db, '+628111')
    const removed = linkWhatsApp(db, '+628222')
    const lead = insertLead(db, { phoneE164: '+6281234500000' })
    startBatch(db, [lead.id], NOW, { waAccountIds: [removed.id] })
    await processOutbox(db, fakeWa().client, NOW)
    deleteWaAccount(db, removed.id)
    const back = linkWhatsApp(db, '+628222')
    await handleWaEvents(db, [{ kind: 'message', from: '6281234500000', waMessageId: 'in1', body: 'Halo?', timestamp: NOW.getTime(), accountId: back.id }], NOW)
    const wa = fakeWa()
    await processAiJobs(db, wa.client, ai, new Date(NOW.getTime() + 60_000))
    expect(route(wa)).toEqual([{ to: '+6281234500000', from: back.id }])
  })

  it('marks numbers from the old QR login, which never send again', async () => {
    const db = testDb()
    const old = linkWhatsApp(db, '+628111', null, { providerId: null, status: 'disconnected' })
    const official = linkWhatsApp(db, '+628222', 'CS 2')
    expect(await accountView(old)).toMatchObject({ name: '+628111', legacy: true })
    expect(await accountView(official)).toMatchObject({ name: 'CS 2', legacy: false, status: 'connected' })
    expect(accountView(official)).not.toHaveProperty('providerId')
  })
})

describe('chosenSenders', () => {
  it('picks one number, all of them, or the first connected one', () => {
    const db = testDb()
    expect(chosenSenders(db, null)).toEqual([])
    const offline = linkWhatsApp(db, '+628000', null, { status: 'disconnected' })
    const a = linkWhatsApp(db, '+628111')
    const b = linkWhatsApp(db, '+628222')
    const of = (...accounts: { id: number; providerId: string | null }[]) => accounts.map(({ id, providerId }) => ({ id, providerId }))
    expect(chosenSenders(db, null)).toEqual(of(a))
    expect(chosenSenders(db, 'all')).toEqual(of(a, b))
    expect(chosenSenders(db, b.id)).toEqual(of(b))
    expect(chosenSenders(db, offline.id)).toEqual([])
    expect(chosenSenders(db, 999)).toEqual([])
  })
})
