import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settings } from '@/lib/db/schema'
import { SendwiaError } from '@/lib/sendwia/api'
import { getSendwiaApi } from '@/lib/sendwia/config'
import { connectionView, connectSendwia, disconnectSendwia, publicBaseUrl, refreshConnection, webhookSecret } from '@/lib/sendwia/connection'
import { WEBHOOK_EVENTS } from '@/lib/sendwia/events'
import { getWhatsAppClient } from '@/lib/services'
import { getSettings } from '@/lib/settings/repo'
import { listWaAccounts } from '@/lib/wa-accounts/repo'
import { testDb } from '../helpers/db'
import { stubLogin } from '../helpers/env'
import { errorResponse, fakeSendwia, sendwiaAccount, type SendwiaRoute } from '../helpers/sendwia'

const NOW = new Date('2026-10-19T07:00:00Z')
const APP = 'https://bot.example.com'

let keys = 0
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

/** An empty workspace and a SendWia behind every API client the code makes itself. */
function setup(routes: Record<string, SendwiaRoute> = {}) {
  const db = testDb()
  const sendwia = fakeSendwia(routes)
  vi.stubGlobal('fetch', sendwia.fetch)
  // API clients are kept per key for the life of the process, so every test has its own.
  const KEY = `swk_live_rahasia${++keys}_1234`
  const connect = (key = KEY, appUrl: string | undefined = APP, now = NOW) => connectSendwia(db, key, 'main', { api: sendwia.api, appUrl, now })
  const stored = () => JSON.stringify(db.select().from(settings).all())
  return { db, sendwia, connect, stored, KEY }
}

describe('publicBaseUrl', () => {
  it.each([
    ['https://bot.example.com/', 'https://bot.example.com'],
    ['https://bot.example.com:8443/app?x=1', 'https://bot.example.com:8443'],
    ['http://bot.example.com', null],
    ['https://localhost:3000', null],
    ['https://127.0.0.1', null],
    ['https://10.0.0.5', null],
    ['https://192.168.1.2', null],
    ['https://172.16.0.1', null],
    ['https://172.32.0.1', 'https://172.32.0.1'],
    ['https://[::1]:3000', null],
    ['https://leadmap.local', null],
    ['bukan alamat', null],
    ['', null],
    [undefined, null],
  ])('%s -> %s', (url, base) => {
    expect(publicBaseUrl(url)).toBe(base)
  })
})

describe('connectSendwia', () => {
  it('stores the key encrypted, brings in the numbers and shows only a hint', async () => {
    const { db, connect, stored, KEY } = setup()
    expect(connectionView(db)).toEqual({ connected: false, keyHint: null, testMode: false, webhook: false, error: null })
    expect(getWhatsAppClient(db)).toBeNull()

    await connect()
    expect(stored()).not.toContain(KEY)
    expect(stored()).not.toContain('rahasia')
    expect(stored()).not.toContain('whsec_1')
    expect(getSettings(db).sendwiaApiKeyEnc).toMatch(/^v1:/)
    expect(getSettings(db).sendwiaInboundSince).toBe(NOW.getTime())
    expect(listWaAccounts(db)).toMatchObject([{ providerId: 'acc_1', status: 'connected' }])
    expect(connectionView(db)).toEqual({ connected: true, keyHint: 'swk…1234', testMode: false, webhook: true, error: null })
    expect(getWhatsAppClient(db)).not.toBeNull()
  })

  it('cannot read the key any more with another login secret', async () => {
    const { db, connect } = setup()
    await connect()
    vi.stubEnv('AUTH_SECRET', 'another-secret')
    expect(connectionView(db)).toMatchObject({ connected: false, webhook: false })
    expect(getSendwiaApi(db)).toBeNull()
    expect(webhookSecret(db)).toBeNull()
  })

  it('knows a test key, which delivers nothing', async () => {
    const { db, connect } = setup()
    await connect('swk_test_percobaan')
    expect(connectionView(db).testMode).toBe(true)
  })

  it('refuses a key SendWia does not accept', async () => {
    const { db, connect } = setup({ 'GET /me': errorResponse(401, 'invalid_api_key', { message: 'API key salah' }) })
    await expect(connect()).rejects.toThrow('API key salah')
    await expect(connect()).rejects.toBeInstanceOf(SendwiaError)
    expect(getSettings(db).sendwiaApiKeyEnc).toBeNull()
  })

  it('refuses an account without an official number and leaves the old connection alone', async () => {
    const { db, sendwia, connect } = setup()
    await connect()
    sendwia.routes['GET /accounts'] = { data: [sendwiaAccount({ id: 'acc_qr', gateway: 'unofficial' })] }
    await expect(connect('swk_live_lainnya')).rejects.toThrow('belum punya nomor Official')
    expect(connectionView(db)).toMatchObject({ connected: true, keyHint: 'swk…1234', webhook: true })
    expect(listWaAccounts(db)).toMatchObject([{ status: 'connected' }])
  })

  it('needs a login to be configured, or the key could not be sealed', async () => {
    const { db, sendwia, connect } = setup()
    vi.stubEnv('APP_PASSWORD', '')
    await expect(connect()).rejects.toThrow('Login aplikasi belum diatur')
    expect(sendwia.requests).toHaveLength(0)
    expect(getSettings(db).sendwiaApiKeyEnc).toBeNull()
  })
})

describe('webhook', () => {
  it('is registered for this workspace, with a secret only the app can read', async () => {
    const { db, sendwia, connect } = setup()
    await connect()
    expect(sendwia.to('POST /webhooks').map((r) => r.body)).toMatchObject([{ url: `${APP}/api/webhook/sendwia/main`, events: WEBHOOK_EVENTS }])
    expect(webhookSecret(db)).toBe('whsec_1')
  })

  it.each([undefined, 'http://localhost:3000', 'https://localhost:3000', 'https://192.168.1.2'])('is not registered for %s: polling takes over', async (appUrl) => {
    const { db, sendwia, KEY } = setup()
    await connectSendwia(db, KEY, 'main', { api: sendwia.api, appUrl, now: NOW })
    expect(sendwia.to('POST /webhooks')).toHaveLength(0)
    expect(connectionView(db)).toMatchObject({ connected: true, webhook: false, error: null })
    expect(webhookSecret(db)).toBeNull()
  })

  it('is not registered twice, and connecting again keeps the place in the incoming messages', async () => {
    const { db, sendwia, connect, KEY } = setup()
    await connect()
    await connect(KEY, APP, new Date(NOW.getTime() + 60_000))
    await refreshConnection(db, sendwia.api, 'main', APP)
    expect(sendwia.to('POST /webhooks')).toHaveLength(1)
    expect(sendwia.requests.filter((r) => r.method === 'DELETE')).toHaveLength(0)
    expect(getSettings(db).sendwiaInboundSince).toBe(NOW.getTime())
  })

  it('moves along when the app gets another address, and goes when there is none', async () => {
    const { db, sendwia, connect } = setup()
    await connect()
    await refreshConnection(db, sendwia.api, 'main', 'https://baru.example.com')
    expect(sendwia.to('DELETE /webhooks/wbs_1')).toHaveLength(1)
    expect(getSettings(db).sendwiaWebhook).toMatchObject({ id: 'wbs_2', url: 'https://baru.example.com/api/webhook/sendwia/main' })
    expect(webhookSecret(db)).toBe('whsec_2')

    await refreshConnection(db, sendwia.api, 'main', 'http://localhost:3000')
    expect(sendwia.to('DELETE /webhooks/wbs_2')).toHaveLength(1)
    expect(getSettings(db).sendwiaWebhook).toBeNull()
  })

  it('may fail without blocking the connection; the reason is shown until it works', async () => {
    const { db, sendwia, connect } = setup({ 'POST /webhooks': errorResponse(400, 'invalid_url', { message: 'Alamat ditolak' }) })
    await connect()
    expect(connectionView(db)).toMatchObject({ connected: true, webhook: false, error: expect.stringContaining('Alamat ditolak') })
    expect(listWaAccounts(db)).toMatchObject([{ status: 'connected' }])

    sendwia.routes['POST /webhooks'] = { data: { id: 'wbs_9', initial_secret: 'whsec_9' } }
    await refreshConnection(db, sendwia.api, 'main', APP)
    expect(connectionView(db)).toMatchObject({ webhook: true, error: null })
  })
})

describe('changing and removing the key', () => {
  it('removes the webhook of the old key, with the old key, before using a new one', async () => {
    const { db, sendwia, connect, KEY } = setup()
    await connect()
    const later = new Date(NOW.getTime() + 60_000)
    await connect('swk_live_kedua5678', APP, later)
    const [removal] = sendwia.to('DELETE /webhooks/wbs_1')
    expect(removal.headers.authorization).toBe(`Bearer ${KEY}`)
    expect(getSettings(db).sendwiaWebhook).toMatchObject({ id: 'wbs_2' })
    expect(getSettings(db).sendwiaInboundSince).toBe(later.getTime())
    expect(connectionView(db)).toMatchObject({ keyHint: 'swk…5678', webhook: true })
    expect(listWaAccounts(db)).toMatchObject([{ status: 'connected' }])
  })

  it('forgets everything about the connection but keeps the numbers, disconnected', async () => {
    const { db, sendwia, connect, stored } = setup()
    await connect()
    // Also when SendWia cannot be reached to remove the webhook.
    sendwia.routes['DELETE /webhooks/wbs_1'] = errorResponse(500, 'server_error')
    await disconnectSendwia(db)
    expect(sendwia.to('DELETE /webhooks/wbs_1')).toHaveLength(1)
    expect(getSettings(db)).toMatchObject({ sendwiaApiKeyEnc: null, sendwiaWebhook: null, sendwiaInboundSince: null, sendwiaLastError: null })
    expect(stored()).not.toContain('v1:')
    expect(listWaAccounts(db)).toMatchObject([{ providerId: 'acc_1', status: 'disconnected' }])
    expect(connectionView(db)).toMatchObject({ connected: false, keyHint: null, webhook: false })
    expect(getWhatsAppClient(db)).toBeNull()
  })
})
