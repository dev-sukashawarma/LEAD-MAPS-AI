import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { conversations, messages } from '@/lib/db/schema'
import { encryptSecret } from '@/lib/email/secret'
import { getSendwiaApi } from '@/lib/sendwia/config'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { listWaAccounts } from '@/lib/wa-accounts/repo'
import { SendwiaLink } from '@/worker/sendwia'
import { testDb } from '../helpers/db'
import { stubLogin, TEST_SECRET } from '../helpers/env'
import { insertLead } from '../helpers/leads'
import { errorResponse, fakeSendwia, sendwiaInbound, type SendwiaRoute } from '../helpers/sendwia'

const NOW = new Date('2026-10-19T07:00:00Z')
const after = (seconds: number) => new Date(NOW.getTime() + seconds * 1000)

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

/** A workspace whose key was saved earlier, and the worker's link for it. */
function setup(routes: Record<string, SendwiaRoute> = {}) {
  const db = testDb()
  const sendwia = fakeSendwia(routes)
  vi.stubGlobal('fetch', sendwia.fetch)
  updateSettings(db, { sendwiaApiKeyEnc: encryptSecret(`swk_live_worker_${++keys}`, TEST_SECRET), sendwiaInboundSince: NOW.getTime() })
  const link = new SendwiaLink(db, 'main')
  const api = getSendwiaApi(db)!
  const count = () => ({ accounts: sendwia.to('GET /accounts').length, inbound: sendwia.to('GET /messages/inbound').length })
  return { db, sendwia, link, api, count }
}

describe('SendwiaLink', () => {
  it('has a client to send with only while a number is connected', async () => {
    const { db, link, api, sendwia } = setup()
    expect(link.client()).toBeUndefined()
    await link.run(api, NOW)
    expect(listWaAccounts(db)).toMatchObject([{ providerId: 'acc_1', status: 'connected' }])
    await link.client()!.sendText('+6281234500000', 'Halo')
    expect(sendwia.to('POST /messages')[0].body).toMatchObject({ from: 'acc_1', to: '6281234500000' })
  })

  it('fetches incoming messages every few seconds without a webhook, numbers once a minute', async () => {
    const { link, api, count } = setup()
    await link.run(api, NOW)
    expect(count()).toEqual({ accounts: 1, inbound: 1 })
    await link.run(api, after(2))
    expect(count()).toEqual({ accounts: 1, inbound: 1 })
    await link.run(api, after(8))
    expect(count()).toEqual({ accounts: 1, inbound: 2 })
    await link.run(api, after(60))
    expect(count()).toEqual({ accounts: 2, inbound: 3 })
  })

  it('looks only now and then once a webhook delivers the messages', async () => {
    const { db, link, api, count } = setup()
    vi.stubEnv('APP_URL', 'https://bot.example.com')
    await link.run(api, NOW)
    expect(getSettings(db).sendwiaWebhook).toMatchObject({ url: 'https://bot.example.com/api/webhook/sendwia/main' })
    await link.run(api, after(60))
    expect(count().inbound).toBe(1)
    await link.run(api, after(120))
    expect(count().inbound).toBe(2)
  })

  it('registers the webhook once per start, not at every look', async () => {
    const { db, link, api, sendwia } = setup()
    await link.run(api, NOW)
    vi.stubEnv('APP_URL', 'https://bot.example.com')
    await link.run(api, after(60))
    expect(sendwia.to('POST /webhooks')).toHaveLength(0)
    expect(getSettings(db).sendwiaWebhook).toBeNull()
  })

  it('records incoming messages and delivery results', async () => {
    const { db, link, api } = setup({
      'GET /messages/inbound': { data: [sendwiaInbound({ received_at: after(5).toISOString() })], has_more: false },
      'GET /messages': { data: [{ message_id: 'open', status: 'delivered' }], has_more: false },
    })
    const lead = insertLead(db, { phoneE164: '+6281234500000' })
    const conv = db.insert(conversations).values({ leadId: lead.id, waFromPhone: '+6285717054445', updatedAt: NOW }).returning().get()
    db.insert(messages).values({ conversationId: conv.id, direction: 'out', author: 'template', body: 'Halo', waMessageId: 'open', status: 'sent', createdAt: NOW }).run()
    await link.run(api, after(10))
    expect(db.select().from(messages).where(eq(messages.conversationId, conv.id)).all()).toMatchObject([
      { waMessageId: 'open', status: 'delivered' },
      { waMessageId: 'wamid.in1', direction: 'in' },
    ])
  })

  it('shows a problem in the panel until a later round works', async () => {
    const { db, link, api, sendwia } = setup({ 'GET /messages/inbound': errorResponse(401, 'invalid_api_key', { message: 'API key dicabut' }) })
    await expect(link.run(api, NOW)).rejects.toThrow('API key dicabut')
    expect(getSettings(db).sendwiaLastError).toBe('API key dicabut')
    sendwia.routes['GET /messages/inbound'] = { data: [] }
    await link.run(api, after(8))
    expect(getSettings(db).sendwiaLastError).toBeNull()
  })

  it('keeps a webhook problem visible after an earlier round failed', async () => {
    const { db, link, api, sendwia } = setup({ 'GET /accounts': errorResponse(500, 'server_error') })
    vi.stubEnv('APP_URL', 'https://bot.example.com')
    await link.run(api, NOW).catch(() => {})
    sendwia.routes['GET /accounts'] = fakeSendwia().routes['GET /accounts']
    sendwia.routes['POST /webhooks'] = errorResponse(400, 'invalid_url', { message: 'Alamat ditolak' })
    await link.run(api, after(60))
    expect(getSettings(db).sendwiaLastError).toContain('Alamat ditolak')
  })

  it('says nothing about a key that was removed while it was being used', async () => {
    const { db, link, api, sendwia } = setup()
    sendwia.routes['GET /accounts'] = () => {
      updateSettings(db, { sendwiaApiKeyEnc: null, sendwiaLastError: null })
      return errorResponse(401, 'invalid_api_key')
    }
    await link.run(api, NOW)
    expect(getSettings(db).sendwiaLastError).toBeNull()
  })

  it('runs one round at a time in the background, and nothing without a key', async () => {
    const { db, link, sendwia } = setup()
    let answer = () => {}
    sendwia.routes['GET /accounts'] = () => new Promise((resolve) => (answer = () => resolve({ data: [] })))
    link.sync(NOW)
    link.sync(after(120))
    expect(sendwia.requests).toHaveLength(1)
    answer()
    await vi.waitFor(() => expect(sendwia.to('GET /messages/inbound')).toHaveLength(1))

    updateSettings(db, { sendwiaApiKeyEnc: null })
    const idle = new SendwiaLink(db, 'main')
    idle.sync(NOW)
    expect(sendwia.to('GET /accounts')).toHaveLength(1)
  })
})
