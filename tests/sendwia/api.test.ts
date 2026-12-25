import { describe, expect, it } from 'vitest'
import { createSendwiaApi, SendwiaError } from '@/lib/sendwia/api'
import { errorResponse, fakeSendwia, jsonResponse, networkError, sendwiaAccount, sendwiaInbound, sendwiaTemplate, type SendwiaRoute } from '../helpers/sendwia'

const TEXT = { from: 'acc_1', to: '6281234500000', type: 'text', text: { body: 'Halo' } }

/** Answers with each of these in turn; an Error is thrown, as a broken connection would. */
function inTurn(...answers: (Response | Error | Record<string, unknown>)[]): SendwiaRoute {
  return () => {
    const next = answers.shift()!
    if (next instanceof Error) throw next
    return next as Record<string, unknown>
  }
}

const failure = (promise: Promise<unknown>) => promise.then(() => expect.unreachable('should fail'), (e: SendwiaError) => e)

describe('requests', () => {
  it('sends the key as a bearer token to /api/v2 of the given address', async () => {
    const s = fakeSendwia()
    await s.api.me()
    expect(s.requests[0]).toMatchObject({ method: 'GET', headers: { authorization: 'Bearer swk_test_fake' } })
    expect(s.requests[0].url.href).toBe('https://sendwia.test/api/v2/me')
    expect(s.requests[0].headers).not.toHaveProperty('content-type')
    expect(s.requests[0].headers).not.toHaveProperty('idempotency-key')
  })

  it('talks to api.sendwia.com by default', async () => {
    const s = fakeSendwia()
    await createSendwiaApi({ apiKey: 'k', fetch: s.fetch }).me()
    expect(s.requests[0].url.origin).toBe('https://api.sendwia.com')
  })

  it('escapes query values and leaves out empty ones', async () => {
    const s = fakeSendwia()
    await s.api.inbound()
    await s.api.inbound('in_88&limit=1')
    await s.api.sentMessages(new Date('2026-10-19T06:00:00Z'))
    await s.api.approvedTemplates('acc_1')
    expect(s.requests.map((r) => r.query)).toEqual([
      { limit: '100' },
      { limit: '100', cursor: 'in_88&limit=1' },
      { source: 'api', created_after: '2026-10-19T06:00:00.000Z', limit: '100' },
      { gateway: 'official', status: 'approved', from: 'acc_1' },
    ])
  })
})

describe('answers', () => {
  it('reads lists as data: [...] and as data: { data: [...] }', async () => {
    const account = sendwiaAccount()
    const s = fakeSendwia({ 'GET /accounts': inTurn({ data: [account] }, { data: { object: 'list', data: [account] } }, { data: null }, {}) })
    expect(await s.api.accounts()).toEqual([account])
    expect(await s.api.accounts()).toEqual([account])
    expect(await s.api.accounts()).toEqual([])
    expect(await s.api.accounts()).toEqual([])
  })

  it('pages with next_cursor until has_more is false', async () => {
    const message = sendwiaInbound()
    const s = fakeSendwia({
      'GET /messages/inbound': inTurn(
        { data: [message], has_more: true, next_cursor: 'in_1' },
        { data: [], has_more: false, next_cursor: 'in_0' },
        { data: [] },
      ),
    })
    expect(await s.api.inbound()).toEqual({ items: [message], nextCursor: 'in_1' })
    expect(await s.api.inbound('in_1')).toEqual({ items: [], nextCursor: null })
    expect(await s.api.inbound()).toEqual({ items: [], nextCursor: null })
  })

  it('keeps only official templates Meta approved', async () => {
    const ok = sendwiaTemplate()
    const s = fakeSendwia({
      'GET /templates': { data: [ok, sendwiaTemplate({ id: 2, status: 'PENDING' }), sendwiaTemplate({ id: 3, gateway: 'unofficial', status: null })] },
    })
    expect(await s.api.approvedTemplates('acc_1')).toEqual([ok])
  })

  it('reads the account behind the key, with gaps filled', async () => {
    const s = fakeSendwia({ 'GET /me': inTurn({ data: { account: { name: 'Toko' }, livemode: false, balance: { amount: 5, currency: 'IDR' } } }, { data: {} }) })
    expect(await s.api.me()).toEqual({ account: { name: 'Toko' }, livemode: false, balance: { amount: 5, currency: 'IDR' } })
    expect(await s.api.me()).toEqual({ account: { name: null }, livemode: true, balance: null })
  })
})

describe('errors', () => {
  it('carries everything SendWia says about a failure', async () => {
    const s = fakeSendwia({
      'POST /messages': errorResponse(422, 'spend_limit_reached', { message: 'Batas tercapai', retriable: true, retry_after: 3600, provider_code: '131042' }),
    })
    const err = await failure(s.api.send(TEXT))
    expect(err).toBeInstanceOf(SendwiaError)
    expect(err).toMatchObject({
      status: 422,
      code: 'spend_limit_reached',
      message: 'Batas tercapai',
      retriable: true,
      retryAfter: 3600,
      requestId: 'req_test',
      providerCode: 131042,
    })
  })

  it('makes sense of answers that are not JSON', async () => {
    const s = fakeSendwia({ 'GET /accounts': inTurn(new Response('<html>', { status: 401 }), new Response('', { status: 429 }), new Response('', { status: 404 })) })
    expect(await failure(s.api.accounts())).toMatchObject({ code: 'http_401', message: 'API key SendWia ditolak', retriable: false })
    expect(await failure(s.api.accounts())).toMatchObject({ code: 'http_429', retriable: true, retryAfter: null, providerCode: undefined })
    expect(await failure(s.api.accounts())).toMatchObject({ code: 'http_404', retriable: false })
  })

  it('treats a 200 that says "failed" as a failure', async () => {
    const s = fakeSendwia({ 'POST /messages': { data: { id: 'msg_1', status: 'failed', message_id: null } } })
    expect(await failure(s.api.send(TEXT))).toMatchObject({ code: 'send_failed', retriable: false })
  })
})

describe('send', () => {
  it('posts the message with an Idempotency-Key and returns the WhatsApp id', async () => {
    const s = fakeSendwia()
    expect(await s.api.send(TEXT, 'key-1')).toEqual({ messageId: 'wamid.s1' })
    expect(s.requests[0]).toMatchObject({ method: 'POST', path: '/messages', body: TEXT, headers: { 'idempotency-key': 'key-1', 'content-type': 'application/json' } })
  })

  it('makes up a different key for every message without one', async () => {
    const s = fakeSendwia()
    await s.api.send(TEXT)
    await s.api.send(TEXT)
    const [a, b] = s.requests.map((r) => r.headers['idempotency-key'])
    expect(a).toBeTruthy()
    expect(b).toBeTruthy()
    expect(a).not.toBe(b)
  })

  it('falls back to SendWia’s id, then to the key, so a sent message always has one', async () => {
    const s = fakeSendwia({ 'POST /messages': inTurn({ data: { id: 'msg_9', status: 'sent', message_id: null } }, {}) })
    expect(await s.api.send(TEXT)).toEqual({ messageId: 'msg_9' })
    expect(await s.api.send(TEXT, 'key-1')).toEqual({ messageId: 'sendwia-key-1' })
  })
})

describe('retries', () => {
  const sent = { data: { status: 'sent', message_id: 'wamid.1' } }

  it.each([
    ['a network error', networkError()],
    ['a 503', errorResponse(503, 'unavailable')],
    ['a 502', new Response('Bad gateway', { status: 502 })],
  ])('repeats a send once after %s, with the same key', async (_name, first) => {
    const s = fakeSendwia({ 'POST /messages': inTurn(first, sent) })
    expect(await s.api.send(TEXT)).toEqual({ messageId: 'wamid.1' })
    const keys = s.requests.map((r) => r.headers['idempotency-key'])
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBe(keys[0])
    expect(s.requests[1].body).toEqual(s.requests[0].body)
  })

  it('gives up after the second try', async () => {
    const s = fakeSendwia({ 'POST /messages': () => Promise.reject(networkError()) })
    await expect(s.api.send(TEXT)).rejects.toThrow('fetch failed')
    expect(s.requests).toHaveLength(2)
  })

  it('repeats reads too', async () => {
    const s = fakeSendwia({ 'GET /accounts': inTurn(networkError(), { data: [] }) })
    expect(await s.api.accounts()).toEqual([])
    expect(s.requests).toHaveLength(2)
  })

  it('never repeats a POST without a key: it could happen twice', async () => {
    const s = fakeSendwia({ 'POST /webhooks': errorResponse(503, 'unavailable'), 'POST /media': () => Promise.reject(networkError()) })
    await expect(s.api.createWebhook('https://app.example/x', ['message.received'])).rejects.toMatchObject({ status: 503 })
    await expect(s.api.uploadMedia(new Blob(['x']), 'x.jpg')).rejects.toThrow('fetch failed')
    expect(s.requests).toHaveLength(2)
  })

  it.each([400, 401, 409, 422, 429, 500])('does not repeat after a %i', async (status) => {
    const s = fakeSendwia({ 'POST /messages': errorResponse(status, 'x', { retriable: true }) })
    await expect(s.api.send(TEXT)).rejects.toMatchObject({ status })
    expect(s.requests).toHaveLength(1)
  })
})

describe('media and webhooks', () => {
  it('uploads a file as multipart and returns its public address', async () => {
    const s = fakeSendwia()
    expect(await s.api.uploadMedia(new Blob(['abc'], { type: 'image/jpeg' }), 'promo.jpg')).toBe('https://media.sendwia.com/promo.jpg')
    const file = s.requests[0].form!.get('file') as File
    expect([file.name, file.type, await file.text()]).toEqual(['promo.jpg', 'image/jpeg', 'abc'])
    // fetch adds the multipart boundary itself.
    expect(s.requests[0].headers).not.toHaveProperty('content-type')
    s.routes['POST /media'] = jsonResponse(200, { data: {} })
    await expect(s.api.uploadMedia(new Blob(['abc']), 'promo.jpg')).rejects.toThrow('alamat foto')
  })

  it('subscribes without group messages and deletes by id', async () => {
    const s = fakeSendwia()
    expect(await s.api.createWebhook('https://app.example/hook', ['message.received'])).toMatchObject({ id: 'wbs_1', initial_secret: 'whsec_1' })
    expect(s.requests[0].body).toMatchObject({ url: 'https://app.example/hook', events: ['message.received'], include_groups: false })
    await s.api.deleteWebhook('wbs/1')
    expect(s.requests[1]).toMatchObject({ method: 'DELETE', path: '/webhooks/wbs%2F1' })
  })
})
