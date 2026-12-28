import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deliverHandoffs } from '@/lib/chatgercep/handoff'
import type { Db } from '@/lib/db/client'
import { campaigns, conversations, leads, outbox, waAccounts } from '@/lib/db/schema'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { markOptedOut } from '@/lib/leads/opt-out'
import { processOutbox } from '@/lib/queue/outbox'
import { SendwiaError } from '@/lib/sendwia/api'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { tick } from '@/worker/tick'
import { fakeChatgercep, linkChatgercep, noAnswer, refusal, type ChatgercepRoute } from '../helpers/chatgercep'
import { testDb } from '../helpers/db'
import { stubLogin } from '../helpers/env'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'
import { startBatch, TEMPLATE } from '../helpers/outreach'
import { linkWhatsApp } from '../helpers/wa'

const NOW = new Date('2026-10-19T06:00:00Z')
const after = (seconds: number) => new Date(NOW.getTime() + seconds * 1000)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

beforeEach(() => {
  stubLogin()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const items = (db: Db) => db.select().from(outbox).all()
const item = (db: Db) => items(db)[0]
const chat = (db: Db) => db.select().from(conversations).get()

/** One queued lead on the number ChatGercep answers. */
function queued({ routes = {}, fail }: { routes?: Record<string, ChatgercepRoute>; fail?: Parameters<typeof fakeWa>[0] } = {}) {
  const db = testDb()
  const account = linkWhatsApp(db, '+628111')
  linkChatgercep(db)
  const lead = insertLead(db, { name: 'Bengkel Jaya', city: 'Depok', category: 'Bengkel mobil', phoneE164: '+6281234500000' })
  startBatch(db, [lead.id], NOW, {
    template: TEMPLATE,
    variables: [{ field: 'name' }, { text: 'Robot Penjaga Review Google' }],
    instructions: 'Saya Budi, tawarkan robot review.',
  })
  return { db, account, lead, wa: fakeWa(fail), chatgercep: fakeChatgercep(routes) }
}
const failWith = (...errors: Error[]) => () => errors.shift()

describe('an opener from the number ChatGercep answers', () => {
  it('is announced before it is sent, then the chat belongs to ChatGercep', async () => {
    let sentWhenAnnounced = -1
    const t = queued({ routes: { daftar: () => ((sentWhenAnnounced = t.wa.calls.length), { ok: true }) } })
    expect(await processOutbox(t.db, t.wa.client, NOW)).toEqual({ processed: true })
    expect(sentWhenAnnounced).toBe(0)
    const { handoffId } = item(t.db)
    expect(handoffId).toMatch(UUID)
    expect(t.chatgercep.requests.map((r) => r.body)).toEqual([
      {
        aksi: 'daftar',
        sumber: 'leads',
        id: handoffId,
        telepon: '6281234500000',
        teks: 'Halo Bengkel Jaya, kami supplier di Robot Penjaga Review Google. Boleh kirim katalog?',
        usaha: 'Bengkel Jaya',
        kota: 'Depok',
        kategori: 'Bengkel mobil',
        isian: ['Robot Penjaga Review Google'],
        arahan: 'Saya Budi, tawarkan robot review.',
      },
    ])
    expect(item(t.db)).toMatchObject({ status: 'sent', attempts: 1, handoffState: 'confirm' })
    expect(chat(t.db)).toMatchObject({ handledBy: 'chatgercep', waAccountId: t.account.id, waFromPhone: '+628111' })

    expect(await deliverHandoffs(t.db, NOW)).toBe(1)
    expect(t.chatgercep.sent('terkirim')).toEqual([{ aksi: 'terkirim', id: handoffId, pada: NOW.getTime() / 1000, pesan_id: 'wamid.out1' }])
    expect(item(t.db).handoffState).toBe('confirmed')
    expect(await deliverHandoffs(t.db, after(3600))).toBe(0)
    expect(t.chatgercep.requests).toHaveLength(2)
  })

  it('keeps every field within the limits of the contract', async () => {
    const t = queued()
    t.db.update(leads).set({ name: `${'N'.repeat(119)}😀`, city: 'K'.repeat(200), category: null }).run()
    t.db.update(campaigns).set({
      template: { ...TEMPLATE, body: `{{var1}} ${'x'.repeat(3000)}`, keys: ['var1'] },
      variableMap: [...Array.from({ length: 12 }, () => ({ text: 'y'.repeat(400) }))],
      instructions: 'z'.repeat(5000),
    }).run()
    await processOutbox(t.db, t.wa.client, NOW)
    const [body] = t.chatgercep.sent('daftar')
    expect(body.usaha).toBe('N'.repeat(119)) // half an emoji would be refused by ChatGercep's database
    expect([body.teks.length, body.kota.length, body.isian.length, body.isian[0].length, body.arahan.length]).toEqual([2000, 80, 8, 300, 1200])
    expect(body).not.toHaveProperty('kategori')
  })

  it.each([
    ['nobody answers', noAnswer, 'ChatGercep tidak bisa dihubungi'],
    ['the number is not ready', refusal(409, 'nomor_tidak_siap', 'Bot nomor ini mati'), 'Bot nomor ini mati'],
    ['ChatGercep crashes', refusal(500, 'galat_server', 'Galat di server'), 'Galat di server'],
    ['a login page answers', new Response('<html>'), 'Alamat ini tidak menjawab seperti ChatGercep (200)'],
  ] as const)('waits without using up an attempt while %s', async (_name, route, reason) => {
    const t = queued({ routes: { daftar: route as ChatgercepRoute } })
    expect(await processOutbox(t.db, t.wa.client, NOW)).toEqual({ processed: false })
    expect(t.wa.calls).toEqual([])
    const waiting = item(t.db)
    expect(waiting).toMatchObject({ status: 'pending', attempts: 0, idempotencyKey: null, sendAfter: after(60), lastError: expect.stringContaining(reason) })
    expect(getSettings(t.db)).toMatchObject({ globalPause: false, chatgercepLastError: reason })
    expect(chat(t.db)).toBeUndefined()
    expect(t.db.select().from(waAccounts).get()!.nextAllowedAt).toEqual(after(60)) // the whole number waits
    // Asked once a minute, not at every tick.
    await processOutbox(t.db, t.wa.client, after(30))
    expect(t.chatgercep.sent('daftar')).toHaveLength(1)

    t.chatgercep.routes.daftar = { ok: true }
    expect((await processOutbox(t.db, t.wa.client, after(60))).processed).toBe(true)
    expect(t.chatgercep.sent('daftar').map((b) => b.id)).toEqual([waiting.handoffId, waiting.handoffId])
    expect(item(t.db)).toMatchObject({ status: 'sent', attempts: 1 })
    expect(getSettings(t.db).chatgercepLastError).toBeNull()
  })

  it.each([
    ['refused', () => {}, 'Kunci dicabut'],
    ['unreadable since the login changed', () => vi.stubEnv('AUTH_SECRET', 'another-secret'), 'tidak bisa dibuka lagi'],
  ])('pauses sending with a clear message when the key is %s', async (_name, change, reason) => {
    const t = queued({ routes: { daftar: refusal(401, 'kunci_tidak_sah', 'Kunci dicabut') } })
    change()
    await processOutbox(t.db, t.wa.client, NOW)
    expect(t.wa.calls).toEqual([])
    expect(getSettings(t.db)).toMatchObject({ globalPause: true, pauseReason: expect.stringMatching(/ChatGercep.*CHATGERCEP_KEY/) })
    expect(getSettings(t.db).pauseReason).toContain(reason)
    expect(item(t.db)).toMatchObject({ status: 'pending', attempts: 0, sendAfter: NOW })
  })

  it('goes on with the next lead when ChatGercep refuses the data of one', async () => {
    const t = queued({ routes: { daftar: (req) => (req.body.usaha === 'Bengkel Jaya' ? refusal(400, 'isian_tidak_sah', 'Telepon tidak sah') : { ok: true }) } })
    startBatch(t.db, [insertLead(t.db, { name: 'Toko Dua' }).id], NOW)
    await processOutbox(t.db, t.wa.client, NOW)
    expect((await processOutbox(t.db, t.wa.client, after(2))).processed).toBe(true)
    expect(items(t.db)).toMatchObject([{ status: 'pending', attempts: 0, sendAfter: after(1800), lastError: 'ChatGercep: Telepon tidak sah' }, { status: 'sent' }])
  })

  it('does not hold up openers from other numbers, whose leads the AI here answers', async () => {
    const t = queued({ routes: { daftar: noAnswer } })
    const other = linkWhatsApp(t.db, '+628222')
    startBatch(t.db, [insertLead(t.db).id], NOW, { waAccountIds: [other.id] })
    expect((await processOutbox(t.db, t.wa.client, NOW)).processed).toBe(true)
    expect(t.wa.calls).toMatchObject([{ from: other.id }])
    expect(items(t.db)).toMatchObject([{ status: 'pending' }, { status: 'sent', handoffId: null, handoffState: null }])
    expect(chat(t.db)).toMatchObject({ waAccountId: other.id, handledBy: null })
    expect(t.chatgercep.sent('daftar')).toHaveLength(1)
  })

  it.each([
    ['the owner pauses', (db: Db) => updateSettings(db, { globalPause: true })],
    ['the lead asks to stop', (db: Db) => markOptedOut(db, { id: 1, phoneE164: '+6281234500000' }, 'keyword', NOW)],
    ['the lead is deleted', (db: Db) => db.delete(leads).run()],
    ['ChatGercep is disconnected', (db: Db) => updateSettings(db, { chatgercep: null })],
  ])('is not sent when, while ChatGercep answers, %s', async (_name, meanwhile) => {
    const t = queued({ routes: { daftar: () => (meanwhile(t.db), { ok: true }) } })
    expect((await processOutbox(t.db, t.wa.client, NOW)).processed).toBe(false)
    expect(t.wa.calls).toEqual([])
  })
})

describe('what became of the opener', () => {
  it('is reported until ChatGercep has accepted it, also after a restart', async () => {
    const t = queued({ routes: { terkirim: noAnswer } })
    const work = (at: Date) => tick({ db: t.db, places: { textSearch: async () => ({}) }, loadCities: () => [], wa: t.wa.client, now: () => at })
    await work(NOW)
    expect(item(t.db)).toMatchObject({ status: 'sent', handoffState: 'confirm' })
    await work(after(10)) // not at every tick
    expect(t.chatgercep.sent('terkirim')).toHaveLength(1)
    await work(after(30))
    t.chatgercep.routes.terkirim = { ok: true }
    await work(after(60))
    expect(t.chatgercep.sent('terkirim').map((b) => b.id)).toEqual(Array(3).fill(item(t.db).handoffId))
    expect(item(t.db).handoffState).toBe('confirmed')
  })

  it.each([
    ['is not on WhatsApp', new SendwiaError(422, 'send_failed', 'x', false, null, null, 131026)],
    ['wrote STOP earlier', new SendwiaError(422, 'recipient_unsubscribed', 'x')],
    ['is refused for another reason', new SendwiaError(422, 'content_blocked', 'x')],
  ])('is a cancellation when the lead %s', async (_name, err) => {
    const t = queued({ fail: failWith(err) })
    await processOutbox(t.db, t.wa.client, NOW)
    expect(item(t.db)).toMatchObject({ status: 'failed', handoffState: 'cancel' })
    await deliverHandoffs(t.db, NOW)
    expect(t.chatgercep.sent('batal')).toEqual([{ aksi: 'batal', id: item(t.db).handoffId }])
    expect(item(t.db).handoffState).toBe('cancelled')
  })

  it('is no cancellation while an earlier try may have arrived', async () => {
    const t = queued({ fail: failWith(new TypeError('fetch failed'), new SendwiaError(422, 'send_failed', 'x', false, null, null, 131026)) })
    await processOutbox(t.db, t.wa.client, NOW)
    expect(item(t.db)).toMatchObject({ status: 'pending', handoffState: 'registered' })
    await processOutbox(t.db, t.wa.client, after(60))
    expect(item(t.db)).toMatchObject({ status: 'failed', handoffState: 'registered' })
    await deliverHandoffs(t.db, after(60))
    expect(t.chatgercep.sent('batal')).toEqual([])
    // The same opener kept its name over both tries.
    expect(new Set(t.chatgercep.sent('daftar').map((b) => b.id)).size).toBe(1)
  })

  it('is no cancellation either when the answer to the very first try got lost on the way', async () => {
    const err = new SendwiaError(422, 'send_failed', 'x', false, null, null, 131026)
    err.maybeDelivered = true // the quick second request was refused, the first one may have gone through
    const t = queued({ fail: failWith(err) })
    await processOutbox(t.db, t.wa.client, NOW)
    expect(item(t.db)).toMatchObject({ status: 'failed', handoffState: 'registered' })
  })

  it('stays open while SendWia is the problem and nothing was refused for good', async () => {
    const t = queued({ fail: failWith(new SendwiaError(422, 'insufficient_balance', 'Saldo tidak cukup')) })
    await processOutbox(t.db, t.wa.client, NOW)
    expect(item(t.db)).toMatchObject({ status: 'pending', attempts: 0, handoffState: 'registered' })
    updateSettings(t.db, { globalPause: false })
    await processOutbox(t.db, t.wa.client, NOW)
    expect(item(t.db)).toMatchObject({ status: 'sent', handoffState: 'confirm' })
  })

  it('becomes a cancellation when Meta refuses it later, also while the confirmation is on its way', async () => {
    const refused = (db: Db) => handleWaEvents(db, [{ kind: 'status', waMessageId: 'wamid.out1', status: 'failed', errorCode: 131049 }], NOW)
    const t = queued({ routes: { terkirim: async () => (await refused(t.db), { ok: true }) } })
    await processOutbox(t.db, t.wa.client, NOW)
    await deliverHandoffs(t.db, NOW)
    expect(item(t.db)).toMatchObject({ status: 'failed', handoffState: 'cancel' })
    await deliverHandoffs(t.db, after(2))
    expect(t.chatgercep.sent('batal')).toHaveLength(1)
    expect(item(t.db).handoffState).toBe('cancelled')
    // Whoever writes in this chat later is still ChatGercep's.
    expect(chat(t.db)!.handledBy).toBe('chatgercep')
  })

  it('cancels a registered opener whose lead asked to stop before it left', async () => {
    const t = queued({ routes: { daftar: noAnswer } }) // the answer got lost: ChatGercep may know it
    await processOutbox(t.db, t.wa.client, NOW)
    markOptedOut(t.db, { id: t.lead.id, phoneE164: t.lead.phoneE164! }, 'keyword', NOW)
    await processOutbox(t.db, t.wa.client, after(60))
    expect(item(t.db)).toMatchObject({ status: 'failed', handoffState: 'cancel' })
  })

  it('is dropped, not repeated for ever, when ChatGercep refuses the news itself', async () => {
    const t = queued({ routes: { terkirim: refusal(400, 'isian_tidak_sah') } })
    startBatch(t.db, [insertLead(t.db).id], NOW)
    updateSettings(t.db, { minDelaySec: 5, maxDelaySec: 5 })
    await processOutbox(t.db, t.wa.client, NOW)
    await processOutbox(t.db, t.wa.client, after(5))
    t.chatgercep.routes.terkirim = (req) => (req.body.id === items(t.db)[0].handoffId ? refusal(400, 'isian_tidak_sah') : { ok: true })
    expect(await deliverHandoffs(t.db, after(5))).toBe(1)
    expect(items(t.db).map((i) => i.handoffState)).toEqual(['dropped', 'confirmed'])
  })
})

describe('without ChatGercep', () => {
  it('sends openers as before and asks nobody', async () => {
    const t = queued()
    updateSettings(t.db, { chatgercep: null })
    expect((await processOutbox(t.db, t.wa.client, NOW)).processed).toBe(true)
    expect(await deliverHandoffs(t.db, NOW)).toBe(0)
    expect(t.chatgercep.requests).toEqual([])
    expect(item(t.db)).toMatchObject({ status: 'sent', handoffId: null, handoffState: null })
    expect(chat(t.db)!.handledBy).toBeNull()
  })

  it('answers here again after a disconnect, and takes back what an earlier try announced', async () => {
    const t = queued({ fail: failWith(new SendwiaError(429, 'rate_limited', 'x', true)) })
    await processOutbox(t.db, t.wa.client, NOW)
    updateSettings(t.db, { chatgercep: null })
    expect((await processOutbox(t.db, t.wa.client, after(60))).processed).toBe(true)
    expect(chat(t.db)!.handledBy).toBeNull()
    expect(item(t.db).handoffState).toBe('cancel')
    expect(await deliverHandoffs(t.db, after(60))).toBe(0) // nobody to tell yet
    linkChatgercep(t.db)
    expect(await deliverHandoffs(t.db, after(120))).toBe(1)
    expect(t.chatgercep.sent('batal')).toHaveLength(1)
  })
})
