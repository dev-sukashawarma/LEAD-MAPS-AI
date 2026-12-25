import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { Db } from '@/lib/db/client'
import { campaigns, conversations, leads, messages, optOuts, outbox, waAccounts } from '@/lib/db/schema'
import { processOutbox } from '@/lib/queue/outbox'
import { SendwiaError } from '@/lib/sendwia/api'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { MAX_SEND_ATTEMPTS } from '@/lib/whatsapp/errors'
import { testDb } from '../helpers/db'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'
import { startBatch, TEMPLATE } from '../helpers/outreach'
import { linkWhatsApp } from '../helpers/wa'

const NOW = new Date('2026-10-19T06:00:00Z') // 10:00 Dubai
const HOUR = 60 * 60_000
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000)

const item = (db: Db) => db.select().from(outbox).get()!
const leadOf = (db: Db, id: number) => db.select().from(leads).where(eq(leads.id, id)).get()!

/** One queued lead without a timezone (any hour is fine) and a WhatsApp that fails as told. */
function queued(fail?: Parameters<typeof fakeWa>[0]) {
  const db = testDb()
  const lead = insertLead(db)
  startBatch(db, [lead.id], NOW)
  return { db, lead, wa: fakeWa(fail) }
}

/** Fails with each error in turn, then succeeds. */
function failWith(...errors: Error[]) {
  return () => errors.shift()
}

describe('processOutbox', () => {
  it('sends the template with its variables filled in and records what the lead really got', async () => {
    const db = testDb()
    const account = linkWhatsApp(db, '+628111')
    const lead = insertLead(db, { name: 'Gulf  Charcoal\nLLC', city: 'Dubai', timezone: 'Asia/Dubai' })
    startBatch(db, [lead.id], NOW, { template: TEMPLATE, variables: [{ field: 'name' }, { text: 'Jepara' }] })

    const wa = fakeWa()
    expect(await processOutbox(db, wa.client, NOW)).toEqual({ processed: true })
    expect(wa.calls).toEqual([
      { kind: 'template', to: lead.phoneE164, id: 44, params: ['Gulf Charcoal LLC', 'Jepara'], from: account.id, idempotencyKey: expect.any(String) },
    ])

    expect(item(db)).toMatchObject({ status: 'sent', waMessageId: 'wamid.out1', sentAt: NOW, waAccountId: account.id, attempts: 1 })
    expect(leadOf(db, lead.id).waStatus).toBe('contacted')
    expect(db.select().from(messages).all()).toMatchObject([
      {
        author: 'template',
        direction: 'out',
        status: 'sent',
        waMessageId: 'wamid.out1',
        body: 'Halo Gulf Charcoal LLC, kami supplier di Jepara. Boleh kirim katalog?',
      },
    ])
    expect(db.select().from(conversations).get()).toMatchObject({ leadId: lead.id, waAccountId: account.id, waFromPhone: '+628111' })
    // The number waits its delay before the next one, and the batch is finished.
    expect(db.select().from(waAccounts).get()!.nextAllowedAt!.getTime()).toBeGreaterThan(NOW.getTime())
    expect(db.select().from(campaigns).get()!.status).toBe('done')
  })

  it('delays send if outside working hours', async () => {
    const db = testDb()
    const lead = insertLead(db, { timezone: 'Asia/Dubai' })
    startBatch(db, [lead.id], NOW)

    const nightTime = new Date('2026-10-19T18:00:00Z') // 22:00 Dubai
    const wa = fakeWa()
    const res = await processOutbox(db, wa.client, nightTime)
    expect(res.processed).toBe(false)
    expect(wa.calls).toHaveLength(0)
    expect(item(db).status).toBe('pending')
    expect(item(db).sendAfter.getTime()).toBeGreaterThan(nightTime.getTime())
  })

  it('does nothing while paused', async () => {
    const { db, wa } = queued()
    updateSettings(db, { globalPause: true })
    expect((await processOutbox(db, wa.client, NOW)).processed).toBe(false)
    expect(wa.calls).toHaveLength(0)
  })

  it('stops at the daily cap of a number and goes on once the oldest send is a day old', async () => {
    const db = testDb()
    linkWhatsApp(db, '+628111')
    updateSettings(db, { dailyCap: 1, minDelaySec: 5, maxDelaySec: 5 })
    startBatch(db, [insertLead(db).id, insertLead(db).id], NOW)
    const wa = fakeWa()
    await processOutbox(db, wa.client, NOW)
    await processOutbox(db, wa.client, new Date(NOW.getTime() + HOUR))
    expect(wa.calls).toHaveLength(1)
    await processOutbox(db, wa.client, new Date(NOW.getTime() + 24 * HOUR + 1000))
    expect(wa.calls).toHaveLength(2)
  })

  it('handles invalid_recipient without retry', async () => {
    const { db, lead, wa } = queued(() => new SendwiaError(422, 'send_failed', 'Message undeliverable', false, null, null, 131026))
    await processOutbox(db, wa.client, NOW)
    expect(item(db)).toMatchObject({ status: 'failed', lastError: 'Message undeliverable (Meta 131026)' })
    expect(leadOf(db, lead.id).waStatus).toBe('invalid')
  })

  it('marks a lead that already wrote STOP as opted out', async () => {
    const { db, lead, wa } = queued(() => new SendwiaError(422, 'recipient_unsubscribed', 'Nomor ini sudah STOP'))
    await processOutbox(db, wa.client, NOW)
    expect(item(db)).toMatchObject({ status: 'failed', lastError: 'Nomor ini sudah STOP' })
    expect(leadOf(db, lead.id).status).toBe('opted_out')
    expect(db.select().from(optOuts).all()).toMatchObject([{ phoneE164: lead.phoneE164, reason: 'sendwia_stop' }])
    expect(db.select().from(campaigns).get()!.status).toBe('done')
  })

  it.each([
    ['balance', new SendwiaError(422, 'insufficient_balance', 'Saldo tidak cukup'), 'Saldo tidak cukup'],
    ['spam limit at Meta', new SendwiaError(422, 'send_failed', 'Spam rate limit', false, null, null, 131048), 'Spam rate limit (Meta 131048)'],
    ['refused key', new SendwiaError(401, 'unauthorized', 'API key ditolak'), 'API key ditolak'],
  ])('pauses everything on %s without burning the attempts of the lead', async (_name, err, reason) => {
    const { db, lead, wa } = queued(failWith(err))
    await processOutbox(db, wa.client, NOW)
    expect(getSettings(db)).toMatchObject({ globalPause: true, pauseReason: reason })
    expect(item(db)).toMatchObject({ status: 'pending', attempts: 0, lastError: reason })
    expect(leadOf(db, lead.id).waStatus).toBe('queued')

    // Topped up and resumed: the same lead gets the message.
    updateSettings(db, { globalPause: false, pauseReason: null })
    expect((await processOutbox(db, wa.client, NOW)).processed).toBe(true)
    expect(item(db).status).toBe('sent')
  })

  it('repeats a send that got no answer with the same Idempotency-Key', async () => {
    const { db, wa } = queued(failWith(new TypeError('fetch failed'), new SendwiaError(503, 'unavailable', 'x', true)))
    await processOutbox(db, wa.client, NOW)
    const key = item(db).idempotencyKey
    expect(key).toBeTruthy()
    expect(item(db)).toMatchObject({ status: 'pending', attempts: 1, sendAfter: minutes(1) })

    await processOutbox(db, wa.client, minutes(1))
    expect(item(db)).toMatchObject({ status: 'pending', attempts: 2, idempotencyKey: key, sendAfter: minutes(6) })
    await processOutbox(db, wa.client, minutes(6))
    expect(item(db).status).toBe('sent')
    expect(wa.calls.map((c) => c.idempotencyKey)).toEqual([key, key, key])
  })

  it('uses a new key after SendWia answered with a refusal', async () => {
    const { db, wa } = queued(failWith(new SendwiaError(429, 'rate_limited', 'Terlalu cepat', true)))
    await processOutbox(db, wa.client, NOW)
    expect(item(db)).toMatchObject({ status: 'pending', idempotencyKey: null })
    await processOutbox(db, wa.client, minutes(1))
    expect(item(db).status).toBe('sent')
    expect(wa.calls[1].idempotencyKey).toBeTruthy()
    expect(wa.calls[1].idempotencyKey).not.toBe(wa.calls[0].idempotencyKey)
  })

  it('waits as long as SendWia asks, but never less than its own backoff', async () => {
    const long = queued(failWith(new SendwiaError(429, 'rate_limited', 'x', true, 900)))
    await processOutbox(long.db, long.wa.client, NOW)
    expect(item(long.db).sendAfter).toEqual(minutes(15))
    await processOutbox(long.db, long.wa.client, minutes(14))
    expect(long.wa.calls).toHaveLength(1)

    const short = queued(failWith(new SendwiaError(429, 'rate_limited', 'x', true, 5)))
    await processOutbox(short.db, short.wa.client, NOW)
    expect(item(short.db).sendAfter).toEqual(minutes(1))
  })

  it('gives up only after about a day of trying', async () => {
    const { db, wa } = queued(() => new TypeError('fetch failed'))
    for (let i = 0; i < 20; i++) await processOutbox(db, wa.client, new Date(NOW.getTime() + i * HOUR))
    expect(item(db).status).toBe('pending')
    for (let i = 20; i < 60; i++) await processOutbox(db, wa.client, new Date(NOW.getTime() + i * HOUR))
    expect(wa.calls).toHaveLength(MAX_SEND_ATTEMPTS)
    expect(item(db)).toMatchObject({ status: 'failed', lastError: 'fetch failed' })
  })

  it('fails batches from before templates instead of sending anything', async () => {
    const { db, wa } = queued()
    db.update(campaigns).set({ template: null }).run()
    await processOutbox(db, wa.client, NOW)
    expect(wa.calls).toHaveLength(0)
    expect(item(db)).toMatchObject({ status: 'failed', lastError: expect.stringContaining('tanpa template') })
    expect(db.select().from(campaigns).get()!.status).toBe('done')
  })

  it('holds attached promo photos for the conversation instead of sending them with the first message', async () => {
    const db = testDb()
    const lead = insertLead(db)
    startBatch(db, [lead.id], NOW, { images: ['/api/media/uploads/promo1.jpg', '/api/media/uploads/promo2.jpg'] })
    const wa = fakeWa()
    expect((await processOutbox(db, wa.client, NOW)).processed).toBe(true)
    expect(wa.calls.map((c) => c.kind)).toEqual(['template'])
    expect(db.select().from(messages).all()).toHaveLength(1)
  })

  // The worker stopped between locking a row and SendWia's answer.
  it('picks up a send that was interrupted by a restart, with the same key', async () => {
    const { db, wa } = queued()
    db.update(outbox).set({ status: 'sending', attempts: 1, idempotencyKey: 'key-before-restart' }).run()
    for (let i = 0; i < 4; i++) await processOutbox(db, wa.client, new Date(NOW.getTime() + i * HOUR))
    expect(wa.calls.map((c) => c.idempotencyKey)).toEqual(['key-before-restart'])
  })
})
