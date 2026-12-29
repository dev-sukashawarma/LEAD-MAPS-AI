import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as route from '@/app/api/chatgercep/connection/route'
import { GET as SETTINGS } from '@/app/api/settings/route'
import type { Db } from '@/lib/db/client'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { CHATGERCEP_TEST_KEY, fakeChatgercep, linkChatgercep, noAnswer } from '../helpers/chatgercep'
import { testDb } from '../helpers/db'
import { stubLogin } from '../helpers/env'
import { linkWhatsApp } from '../helpers/wa'

const session = vi.hoisted(() => ({ db: null as unknown, admin: true, workspace: 'tokobudi' }))
vi.mock('@/lib/auth/current-user', () => ({ isAdmin: async () => session.admin, requestWorkspace: async () => session.workspace }))
vi.mock('@/lib/db/client', async (original) => ({ ...(await original<typeof import('@/lib/db/client')>()), getDb: async () => session.db }))

let db: Db
let chatgercep: ReturnType<typeof fakeChatgercep>
beforeEach(() => {
  stubLogin()
  session.db = db = testDb()
  session.admin = true
  vi.stubEnv('CHATGERCEP_KEY', undefined)
  vi.stubEnv('BUSINESS_KEYS', undefined)
  chatgercep = fakeChatgercep()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const read = async (res: Response) => ({ status: res.status, json: await res.json() })
const { GET, POST } = route

describe('/api/chatgercep/connection', () => {
  it('does not exist for other logins, or where ChatGercep is not in use', async () => {
    const refused = { status: 403, json: { error: 'Fitur ini tidak aktif' } }
    // A customer's own app: the admin there never sees it either.
    expect(await read(await GET())).toEqual(refused)
    expect(await read(await POST())).toEqual(refused)
    linkChatgercep(db)
    vi.stubEnv('CHATGERCEP_KEY', CHATGERCEP_TEST_KEY)
    session.admin = false
    expect(await read(await GET())).toEqual(refused)
    expect(await read(await POST())).toEqual(refused)
    expect(chatgercep.requests).toEqual([])
    // The key only comes from the server.
    expect(Object.keys(route).sort()).toEqual(['GET', 'POST'])
  })

  it('shows the admin a key set on the server that is not connected yet, and why', async () => {
    vi.stubEnv('CHATGERCEP_KEY', CHATGERCEP_TEST_KEY)
    expect(await read(await GET())).toMatchObject({ status: 200, json: { connected: false, error: null } })
    updateSettings(db, { chatgercepLastError: 'Kunci tidak dikenal' })
    expect((await read(await GET())).json).toMatchObject({ connected: false, error: 'Kunci tidak dikenal' })
  })

  it('shows a business its own ChatGercep, and no other login', async () => {
    vi.stubEnv('BUSINESS_KEYS', `tokobudi=628111,swk_live_budi1234,${CHATGERCEP_TEST_KEY}`)
    session.admin = false
    expect(await read(await GET())).toMatchObject({ status: 200, json: { connected: false } })
    session.workspace = 'tokosari'
    expect((await GET()).status).toBe(403)
    session.workspace = 'tokobudi'
  })

  it('never shows the key', async () => {
    const account = linkWhatsApp(db, '+62 811-1')
    linkChatgercep(db)
    const view = (await read(await GET())).json
    expect(view).toMatchObject({ connected: true, wa: '628111', accountId: account.id, error: null })
    const shown = JSON.stringify([view, (await read(await SETTINGS())).json])
    expect(shown).not.toContain(CHATGERCEP_TEST_KEY)
    expect(shown).not.toContain('v1:')
  })

  it('warns when the number is not ready or not one of the connected SendWia numbers', async () => {
    linkWhatsApp(db, '+628111', null, { status: 'disconnected' })
    linkWhatsApp(db, '+628222')
    linkChatgercep(db)
    chatgercep.routes.GET = { ok: true, nomor: { wa: '628111', label: '' }, siap: false, alasan: 'Bot nomor ini dimatikan' }
    expect((await read(await POST())).json).toMatchObject({ connected: true, accountId: null, label: null, error: 'Bot nomor ini dimatikan' })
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

  it('says so when the saved key can no longer be read', async () => {
    linkChatgercep(db)
    vi.stubEnv('AUTH_SECRET', 'another-secret')
    expect((await read(await GET())).json).toMatchObject({ connected: true, keyHint: null, error: expect.stringContaining('tidak bisa dibuka lagi') })
  })
})
