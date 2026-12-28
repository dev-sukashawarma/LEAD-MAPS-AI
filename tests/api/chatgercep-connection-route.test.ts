import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DELETE, GET, POST, PUT } from '@/app/api/chatgercep/connection/route'
import { GET as SETTINGS } from '@/app/api/settings/route'
import type { Db } from '@/lib/db/client'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { CHATGERCEP_TEST_KEY, fakeChatgercep, linkChatgercep, noAnswer, refusal } from '../helpers/chatgercep'
import { testDb } from '../helpers/db'
import { stubLogin } from '../helpers/env'
import { linkWhatsApp } from '../helpers/wa'

const session = vi.hoisted(() => ({ db: null as unknown, admin: true }))
vi.mock('@/lib/auth/current-user', () => ({ isAdmin: async () => session.admin }))
vi.mock('@/lib/db/client', async (original) => ({ ...(await original<typeof import('@/lib/db/client')>()), getDb: async () => session.db }))

let db: Db
let chatgercep: ReturnType<typeof fakeChatgercep>
beforeEach(() => {
  stubLogin()
  session.db = db = testDb()
  session.admin = true
  chatgercep = fakeChatgercep()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const read = async (res: Response) => ({ status: res.status, json: await res.json() })
const save = async (key: unknown = CHATGERCEP_TEST_KEY, url: unknown = 'https://chatgercep.test') =>
  read(await PUT(new Request('http://localhost/api/chatgercep/connection', { method: 'PUT', body: JSON.stringify({ url, key }) })))

describe('/api/chatgercep/connection', () => {
  it('is closed to every login but the admin', async () => {
    linkChatgercep(db)
    const before = getSettings(db).chatgercep
    session.admin = false
    const refused = { status: 403, json: { error: 'Fitur ini khusus admin' } }
    expect(await read(await GET())).toEqual(refused)
    expect(await read(await POST())).toEqual(refused)
    expect(await save()).toEqual(refused)
    expect(await read(await DELETE())).toEqual(refused)
    expect(getSettings(db).chatgercep).toEqual(before)
    expect(chatgercep.requests).toEqual([])
  })

  it('starts with the usual address and nothing connected', async () => {
    expect(await read(await GET())).toEqual({
      status: 200,
      json: { connected: false, url: 'https://chatgercep.com', keyHint: null, wa: null, label: null, accountId: null, error: null },
    })
    expect(chatgercep.requests).toEqual([])
  })

  it('checks and seals the key, and never shows it again', async () => {
    const account = linkWhatsApp(db, '+62 811-1')
    const saved = await save(` ${CHATGERCEP_TEST_KEY} `, 'https://chatgercep.test/dashboard')
    expect(saved).toEqual({
      status: 200,
      json: { connected: true, url: 'https://chatgercep.test', keyHint: 'cgk…s1a0', wa: '628111', label: 'Toko Makmur', accountId: account.id, error: null },
    })
    expect(getSettings(db).chatgercep!.keyEnc).toMatch(/^v1:/)
    const shown = JSON.stringify([(await read(await GET())).json, (await read(await SETTINGS())).json])
    expect(shown).not.toContain(CHATGERCEP_TEST_KEY)
    expect(shown).not.toContain('v1:')
  })

  it('refuses a wrong key or address without asking anyone', async () => {
    for (const bad of ['', 'cgk_x', `${CHATGERCEP_TEST_KEY}x`, CHATGERCEP_TEST_KEY.replace('_', '-'), 'swk_live_abcdefgh', null]) expect((await save(bad)).status).toBe(400)
    for (const bad of ['', 'http://chatgercep.com', 'ftp://x', null]) expect((await save(undefined, bad)).status).toBe(400)
    expect(chatgercep.requests).toEqual([])
  })

  it('tells a refused key from ChatGercep being down, and keeps the old key in both cases', async () => {
    linkChatgercep(db)
    const before = getSettings(db).chatgercep
    chatgercep.routes.GET = refusal(401, 'kunci_tidak_sah', 'Kunci tidak dikenal')
    expect(await save()).toEqual({ status: 400, json: { error: 'Kunci tidak dikenal' } })
    chatgercep.routes.GET = noAnswer
    expect(await save()).toEqual({ status: 502, json: { error: 'ChatGercep tidak bisa dihubungi' } })
    chatgercep.routes.GET = { ok: true, nomor: { wa: '', label: 'Baru' }, siap: false, alasan: 'Belum tertaut' }
    expect(await save()).toMatchObject({ status: 400, json: { error: expect.stringContaining('belum tertaut') } })
    expect(getSettings(db).chatgercep).toEqual(before)
  })

  it('warns when the number is not ready or not one of the connected SendWia numbers', async () => {
    linkWhatsApp(db, '+628111', null, { status: 'disconnected' })
    linkWhatsApp(db, '+628222')
    chatgercep.routes.GET = { ok: true, nomor: { wa: '628111', label: '' }, siap: false, alasan: 'Bot nomor ini dimatikan' }
    expect((await save()).json).toMatchObject({ connected: true, accountId: null, label: null, error: 'Bot nomor ini dimatikan' })
    // Fixed at ChatGercep: a new look clears the warning.
    chatgercep.routes.GET = { ok: true, nomor: { wa: '628222', label: 'CS' }, siap: true, alasan: null }
    expect((await read(await POST())).json).toMatchObject({ wa: '628222', label: 'CS', accountId: 2, error: null })
    chatgercep.routes.GET = noAnswer
    expect((await read(await POST())).json).toMatchObject({ connected: true, error: 'ChatGercep tidak bisa dihubungi' })
  })

  it('does not bring back a connection that was removed while ChatGercep was answering', async () => {
    linkChatgercep(db)
    chatgercep.routes.GET = () => (updateSettings(db, { chatgercep: null, chatgercepLastError: null }), Promise.reject(new TypeError('fetch failed')))
    expect((await read(await POST())).json).toMatchObject({ connected: false, error: null })
    expect(getSettings(db)).toMatchObject({ chatgercep: null, chatgercepLastError: null })
  })

  it('asks for the key again once the login changed, and forgets it on request', async () => {
    linkChatgercep(db)
    vi.stubEnv('AUTH_SECRET', 'another-secret')
    expect((await read(await GET())).json).toMatchObject({ connected: true, keyHint: null, error: expect.stringContaining('tidak bisa dibuka lagi') })
    expect((await read(await DELETE())).json).toMatchObject({ connected: false })
    expect(getSettings(db).chatgercep).toBeNull()
  })
})
