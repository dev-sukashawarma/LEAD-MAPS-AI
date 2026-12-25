import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '@/lib/db/client'
import { conversations, jobs, leads, messages, optOuts, outbox, waAccounts } from '@/lib/db/schema'
import { encryptSecret } from '@/lib/email/secret'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { processOutbox } from '@/lib/queue/outbox'
import { connectionView, connectSendwia, refreshConnection, webhookSecret } from '@/lib/sendwia/connection'
import { SendwiaWhatsApp } from '@/lib/sendwia/client'
import { SendwiaError } from '@/lib/sendwia/api'
import { pollInbound, pollOwnMessages, pollStatuses } from '@/lib/sendwia/sync'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { SendwiaLink } from '@/worker/sendwia'
import { testDb } from '../helpers/db'
import { stubLogin, TEST_SECRET } from '../helpers/env'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'
import { startBatch } from '../helpers/outreach'
import { errorResponse, fakeSendwia, networkError, sendwiaInbound } from '../helpers/sendwia'
import { linkWhatsApp } from '../helpers/wa'

// Ways the first version lost leads, money or messages; each was reproduced before it was fixed.

const NOW = new Date('2026-10-19T06:00:00Z')
const plus = (seconds: number) => new Date(NOW.getTime() + seconds * 1000)
const APP = 'https://bot.example.com'

let quiet: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  stubLogin()
  quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  quiet.mockRestore()
})

function batch(n: number) {
  const db = testDb()
  updateSettings(db, { sendAnytime: true, unlimitedDaily: true })
  const account = linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' })
  const list = Array.from({ length: n }, () => insertLead(db))
  startBatch(db, list.map((l) => l.id), NOW)
  return { db, account, list }
}
const statuses = (db: Db) => db.select().from(outbox).all().map((o) => o.status)

function chat(db: Db, phone = '+6281234500000', over: Partial<typeof conversations.$inferInsert> = {}) {
  const lead = insertLead(db, { phoneE164: phone })
  const conv = db.insert(conversations).values({ leadId: lead.id, waFromPhone: '+628111', updatedAt: NOW, ...over }).returning().get()
  db.insert(messages).values({ conversationId: conv.id, direction: 'out', author: 'template', body: 'Halo', waMessageId: `open-${conv.id}`, status: 'delivered', createdAt: NOW }).run()
  return { lead, conv }
}

describe('an outage or a broken template does not use up the queue', () => {
  it('keeps every lead through ten minutes without a connection, then sends', async () => {
    const { db } = batch(8)
    const down = fakeWa(() => networkError())
    for (let s = 0; s < 600; s += 2) await processOutbox(db, down.client, plus(s))
    expect(statuses(db)).toEqual(Array(8).fill('pending'))
    expect(down.calls.length).toBeLessThanOrEqual(10) // about one try a minute, not one per tick
    expect(getSettings(db).globalPause).toBe(false)
    expect((await processOutbox(db, fakeWa().client, plus(3600))).processed).toBe(true)
  })

  it('pauses after three refusals in a row, whatever the reason', async () => {
    const { db } = batch(8)
    const wa = fakeWa(() => new SendwiaError(422, 'sesuatu_yang_baru', 'Ditolak'))
    for (let s = 0; s < 3600; s += 60) await processOutbox(db, wa.client, plus(s))
    expect(statuses(db).filter((s) => s === 'failed')).toHaveLength(3)
    expect(getSettings(db)).toMatchObject({ globalPause: true, pauseReason: expect.stringContaining('Ditolak') })
  })
})

describe('nobody pays for or gets the same opener twice', () => {
  it('keeps the key when a lost answer is followed by a refusal', async () => {
    const { db } = batch(1)
    const answers = [() => { throw networkError() }, () => errorResponse(429, 'rate_limited', { retriable: true })]
    const s = fakeSendwia()
    const ok = s.routes['POST /messages'] as () => Record<string, unknown>
    s.routes['POST /messages'] = () => (answers.shift() ?? ok)() as never
    const wa = new SendwiaWhatsApp(db, s.api)
    await processOutbox(db, wa, NOW)
    await processOutbox(db, wa, plus(120))
    const keys = s.to('POST /messages').map((r) => r.headers['idempotency-key'])
    expect(keys).toHaveLength(3)
    expect(new Set(keys).size).toBe(1)
    expect(statuses(db)).toEqual(['sent'])
  })

  it('sends one opener to two listings with the same phone, and finds the chat for the reply', async () => {
    const db = testDb()
    const a = insertLead(db, { phoneE164: '+6281234500000' })
    const b = insertLead(db, { phoneE164: '+6281234500000' })
    expect(startBatch(db, [b.id, a.id], NOW)).toMatchObject({ queued: 1, skipped: 1 })
    expect(startBatch(db, [a.id, b.id], NOW)).toMatchObject({ queued: 0 })

    const other = testDb()
    linkWhatsApp(other, '+628111', null, { providerId: 'acc_1' })
    insertLead(other, { phoneE164: '+6281234500000' }) // listed first, never contacted
    chat(other)
    const res = await handleWaEvents(other, [{ kind: 'message', from: '6281234500000', waMessageId: 'x', body: 'Halo', timestamp: NOW.getTime() }], NOW)
    expect(res.processed).toBe(1)
  })

  it('skips a lead who asked to stop while waiting in the queue', async () => {
    const { db, list } = batch(1)
    await handleWaEvents(db, [{ kind: 'opt_out', phone: list[0].phoneE164! }], NOW)
    const wa = fakeWa()
    await processOutbox(db, wa.client, NOW)
    expect(wa.calls).toHaveLength(0)
    expect(statuses(db)).toEqual(['failed'])
    expect(db.select().from(optOuts).all()).toHaveLength(1)
  })

  it('does not use up real leads with a test key', async () => {
    const { db } = batch(1)
    updateSettings(db, { sendwiaApiKeyEnc: encryptSecret('swk_test_coba1234', TEST_SECRET) })
    const wa = fakeWa()
    await processOutbox(db, wa.client, NOW)
    expect(wa.calls).toHaveLength(0)
    expect(statuses(db)).toEqual(['pending'])
    db.update(leads).set({ placeId: 'test-+62812' }).run()
    expect((await processOutbox(db, wa.client, NOW)).processed).toBe(true)
  })
})

describe('without a webhook nothing is missed', () => {
  it('reads what the owner answered from the phone or the dashboard', async () => {
    const db = testDb()
    linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' })
    const { conv } = chat(db, undefined, { needsHuman: true, lastInboundAt: plus(-600) })
    const s = fakeSendwia({
      'GET /messages': { data: [{ id: 'out_1', account_id: 'acc_1', to: '6281234500000', type: 'text', text: 'Harga 5jt ya', message_id: null, sent_at: plus(-60).toISOString() }], has_more: false },
    })
    expect(await pollOwnMessages(db, s.api, NOW)).toBe(1)
    expect(await pollOwnMessages(db, s.api, NOW)).toBe(0)
    expect(s.requests[0].query).toMatchObject({ source: 'chat', sender: 'agent,phone' })
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!.needsHuman).toBe(false)
    expect(db.select().from(messages).where(eq(messages.author, 'human')).all()).toMatchObject([{ body: 'Harga 5jt ya' }])
  })

  it('waits for a photo that is still being copied, and adds it when it comes late', async () => {
    const db = testDb()
    linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' })
    chat(db)
    updateSettings(db, { sendwiaInboundSince: plus(-60).getTime() })
    const photo = (media_url: string | null) => ({ data: [sendwiaInbound({ type: 'image', text: null, media_url, received_at: NOW.toISOString() })], has_more: false })
    const s = fakeSendwia({ 'GET /messages/inbound': photo(null) })
    expect(await pollInbound(db, s.api, plus(8))).toBe(0)
    expect(await pollInbound(db, s.api, plus(70))).toBe(1) // waited long enough
    s.routes['GET /messages/inbound'] = photo('https://media.sendwia.com/a.jpg')
    expect(await pollInbound(db, s.api, plus(80))).toBe(0)
    expect(db.select().from(messages).where(eq(messages.direction, 'in')).all()).toMatchObject([{ body: '[Foto]', mediaUrl: 'https://media.sendwia.com/a.jpg' }])
    expect(db.select().from(jobs).all()).toHaveLength(1)
  })

  it('starts reading from the clock of SendWia, not of a computer that runs ahead', async () => {
    const db = testDb()
    const real = new Date(Date.now() - 3_600_000)
    const s = fakeSendwia({
      'GET /me': new Response(JSON.stringify({ data: { livemode: true } }), { headers: { Date: real.toUTCString() } }),
    })
    await connectSendwia(db, 'swk_live_jam12345', 'main', { api: s.api, appUrl: undefined, now: new Date() })
    expect(Math.abs(getSettings(db).sendwiaInboundSince! - real.getTime())).toBeLessThan(5_000)
  })

  it('finds the result of a message that was answered without a WhatsApp id', async () => {
    const db = testDb()
    const { conv } = chat(db)
    db.insert(messages).values({ conversationId: conv.id, direction: 'out', author: 'ai', body: '[Foto]', waMessageId: 'msg_413', status: 'sent', createdAt: NOW }).run()
    const s = fakeSendwia({ 'GET /messages': { data: [{ id: 'msg_413', message_id: 'wamid.X', status: 'failed', error: { message: 'Media' } }], has_more: false } })
    expect(await pollStatuses(db, s.api, NOW)).toBe(1)
    expect(db.select().from(messages).where(eq(messages.waMessageId, 'wamid.X')).get()!.status).toBe('failed')
  })
})

describe('a webhook that stopped working is repaired', () => {
  it('turns a disabled one back on and replaces a deleted one', async () => {
    const db = testDb()
    const s = fakeSendwia()
    await connectSendwia(db, 'swk_live_hook1234', 'main', { api: s.api, appUrl: APP, now: NOW })
    s.routes['GET /webhooks/wbs_1'] = { data: { id: 'wbs_1', status: 'disabled' } }
    s.routes['PATCH /webhooks/wbs_1'] = { data: { id: 'wbs_1', status: 'active' } }
    await refreshConnection(db, s.api, 'main', APP)
    expect(s.to('PATCH /webhooks/wbs_1')[0].body).toEqual({ status: 'active' })
    expect(s.to('POST /webhooks')).toHaveLength(1)

    s.routes['GET /webhooks/wbs_1'] = errorResponse(404, 'not_found')
    await refreshConnection(db, s.api, 'main', APP)
    expect(getSettings(db).sendwiaWebhook!.id).toBe('wbs_2')
  })

  it('asks for the key again after the login secret changed, then registers a new webhook', async () => {
    const db = testDb()
    const s = fakeSendwia()
    vi.stubGlobal('fetch', s.fetch)
    await connectSendwia(db, 'swk_live_rotasi123', 'main', { api: s.api, appUrl: APP, now: NOW })
    vi.stubEnv('AUTH_SECRET', 'rahasia-baru')
    expect(connectionView(db)).toMatchObject({ connected: false, webhook: false, error: expect.stringContaining('Tempel API key') })
    new SendwiaLink(db, 'main').sync(NOW)
    expect(db.select().from(waAccounts).get()).toMatchObject({ status: 'disconnected', error: expect.stringContaining('Tempel API key') })

    await connectSendwia(db, 'swk_live_rotasi123', 'main', { api: s.api, appUrl: APP, now: NOW })
    expect(webhookSecret(db)).toBe('whsec_2')
    expect(connectionView(db)).toMatchObject({ connected: true, webhook: true, error: null })
  })
})
