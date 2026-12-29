import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DELETE, GET, POST, PUT } from '@/app/api/whatsapp/connection/route'
import { DELETE as FORGET, PATCH } from '@/app/api/wa-accounts/[id]/route'
import { GET as NUMBERS } from '@/app/api/wa-accounts/route'
import type { Db } from '@/lib/db/client'
import { listWaAccounts } from '@/lib/wa-accounts/repo'
import { testDb } from '../helpers/db'
import { stubLogin } from '../helpers/env'
import { errorResponse, fakeSendwia, networkError, sendwiaAccount } from '../helpers/sendwia'
import { linkWhatsApp } from '../helpers/wa'

const session = vi.hoisted(() => ({ db: null as unknown, admin: true }))
vi.mock('@/lib/db/client', async (original) => ({ ...(await original<typeof import('@/lib/db/client')>()), getDb: async () => session.db }))
vi.mock('@/lib/auth/current-user', () => ({ requestWorkspace: async () => 'toko-budi', isAdmin: async () => session.admin }))

let keys = 0
let key: string
let db: Db
let sendwia: ReturnType<typeof fakeSendwia>

beforeEach(() => {
  stubLogin()
  vi.stubEnv('SENDWIA_API_KEY', undefined)
  vi.stubEnv('BUSINESS_KEYS', undefined)
  session.admin = true
  key = `swk_live_rahasia_${++keys}`
  session.db = db = testDb()
  sendwia = fakeSendwia()
  vi.stubGlobal('fetch', sendwia.fetch)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const read = async (res: Response) => ({ status: res.status, json: await res.json() })
const save = async (apiKey: unknown) => read(await PUT(new Request('http://localhost/api/whatsapp/connection', { method: 'PUT', body: JSON.stringify({ apiKey }) })))

describe('/api/whatsapp/connection', () => {
  it('takes no key from the app once the server has one, and closes to every login but the admin', async () => {
    await save(key)
    const asked = sendwia.requests.length
    vi.stubEnv('SENDWIA_API_KEY', key)
    expect(await read(await GET())).toMatchObject({ status: 200, json: { connected: true } })
    expect(await save(`${key}x`)).toMatchObject({ status: 403, json: { error: expect.stringContaining('di server') } })
    expect((await DELETE()).status).toBe(403)
    session.admin = false
    for (const res of [await GET(), await POST(), await DELETE()]) expect(res.status).toBe(403)
    expect((await save(`${key}x`)).status).toBe(403)
    expect(sendwia.requests).toHaveLength(asked)
    vi.stubEnv('SENDWIA_API_KEY', undefined)
    expect((await read(await GET())).json).toMatchObject({ connected: true })
  })

  it('lets a business see its own connection, which only the server can change', async () => {
    session.admin = false
    vi.stubEnv('BUSINESS_KEYS', `toko-lain=628999,${key}`)
    expect((await GET()).status).toBe(403)
    vi.stubEnv('BUSINESS_KEYS', `toko-budi=628111,${key}`)
    expect((await GET()).status).toBe(200)
    expect(await save(key)).toMatchObject({ status: 403, json: { error: expect.stringContaining('di server') } })
    expect((await DELETE()).status).toBe(403)
    // The admin's own connection does not change because another business was added.
    session.admin = true
    expect((await save(key)).status).toBe(200)
  })

  it('saves a key for the workspace of this login and never shows it again', async () => {
    vi.stubEnv('APP_URL', 'https://bot.example.com')
    const saved = await save(` ${key} `)
    expect(saved).toMatchObject({ status: 200, json: { connected: true, webhook: true } })
    expect(sendwia.requests[0].headers.authorization).toBe(`Bearer ${key}`)
    expect(sendwia.to('POST /webhooks')[0].body.url).toBe('https://bot.example.com/api/webhook/sendwia/toko-budi')
    const shown = await read(await GET())
    expect(shown.json).toEqual(saved.json)
    expect(JSON.stringify(shown.json)).not.toMatch(/rahasia|whsec|v1:/)
  })

  it('refuses something that is not a SendWia key without asking SendWia', async () => {
    for (const bad of ['', 'sk-abc12345678', 'swk_x', 'swk_live_a b c d e f', null]) expect((await save(bad)).status).toBe(400)
    expect(sendwia.requests).toHaveLength(0)
  })

  it('tells a wrong key from SendWia being down', async () => {
    sendwia.routes['GET /me'] = errorResponse(401, 'invalid_api_key', { message: 'API key salah' })
    expect(await save(key)).toEqual({ status: 400, json: { error: 'API key salah' } })
    sendwia.routes['GET /me'] = errorResponse(503, 'unavailable')
    expect((await save(key)).status).toBe(502)
    sendwia.routes['GET /me'] = () => Promise.reject(networkError())
    expect(await save(key)).toMatchObject({ status: 502, json: { error: expect.stringContaining('tidak bisa dihubungi') } })
  })

  it('refreshes the numbers on request and forgets the key', async () => {
    expect((await read(await POST())).status).toBe(400)
    await save(key)
    sendwia.routes['GET /accounts'] = { data: [sendwiaAccount(), sendwiaAccount({ id: 'acc_2', phone_number: '628222' })] }
    expect((await read(await POST())).status).toBe(200)
    expect(listWaAccounts(db)).toHaveLength(2)
    expect(await read(await DELETE())).toMatchObject({ status: 200, json: { connected: false } })
    expect(listWaAccounts(db).map((a) => a.status)).toEqual(['disconnected', 'disconnected'])
  })
})

describe('/api/wa-accounts', () => {
  const params = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })
  const rename = async (id: number, label: unknown) => read(await PATCH(new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ label }) }), params(id)))
  const forget = async (id: number) => read(await FORGET(new Request('http://localhost', { method: 'DELETE' }), params(id)))

  it('renames numbers here, and removes only those that are not connected', async () => {
    const live = linkWhatsApp(db, '+628111')
    const old = linkWhatsApp(db, '+628222', null, { providerId: null, status: 'disconnected' })
    expect(await rename(live.id, ' CS 1 ')).toMatchObject({ status: 200, json: { name: 'CS 1' } })
    expect(await rename(live.id, '')).toMatchObject({ status: 200, json: { name: '+628111', label: null } })
    expect((await rename(live.id, 'x'.repeat(41))).status).toBe(400)
    expect((await rename(999, 'x')).status).toBe(404)

    expect(await forget(live.id)).toMatchObject({ status: 400, json: { error: expect.stringContaining('SendWia') } })
    expect((await forget(old.id)).status).toBe(200)
    expect((await forget(old.id)).status).toBe(404)
    expect((await read(await NUMBERS())).json).toMatchObject([{ id: live.id, legacy: false }])
  })
})
