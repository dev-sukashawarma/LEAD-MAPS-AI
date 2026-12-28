import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSecret } from '@/lib/ai/config'
import type { Db } from '@/lib/db/client'
import { getSettings } from '@/lib/settings/repo'
import { connectedAccounts } from '@/lib/wa-accounts/repo'
import { ServerKeys } from '@/worker/server-keys'
import { CHATGERCEP_TEST_KEY } from '../helpers/chatgercep'
import { testDb } from '../helpers/db'
import { stubLogin } from '../helpers/env'
import { errorResponse, fakeSendwia } from '../helpers/sendwia'

let n = 0
let key: string
let db: Db
let sendwia: ReturnType<typeof fakeSendwia>
let chatgercep: () => Response
beforeEach(() => {
  stubLogin()
  key = `swk_live_server_${++n}`
  db = testDb()
  sendwia = fakeSendwia()
  chatgercep = () => Response.json({ ok: true, nomor: { wa: '628111', label: 'CS' }, siap: true, alasan: null })
  vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => (String(input).startsWith('https://chatgercep.com') ? Promise.resolve(chatgercep()) : sendwia.fetch(input as string, init)))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const saved = () => {
  const s = getSettings(db)
  return { sendwia: openSecret(s.sendwiaApiKeyEnc), chatgercep: openSecret(s.chatgercep?.keyEnc ?? null) }
}

describe('ServerKeys', () => {
  it('connects both keys once, sealed, and then leaves SendWia alone', async () => {
    const keys = new ServerKeys(db, 'main', { SENDWIA_API_KEY: ` ${key} `, CHATGERCEP_KEY: CHATGERCEP_TEST_KEY })
    await keys.run()
    expect(saved()).toEqual({ sendwia: key, chatgercep: CHATGERCEP_TEST_KEY })
    expect(connectedAccounts(db).length).toBeGreaterThan(0)
    expect(JSON.stringify(getSettings(db))).not.toContain(key)
    const asked = sendwia.requests.length
    await keys.run()
    expect(sendwia.requests).toHaveLength(asked)
  })

  it('follows a key that changed on the server, and forgets ChatGercep once it is gone there', async () => {
    await new ServerKeys(db, 'main', { SENDWIA_API_KEY: key, CHATGERCEP_KEY: CHATGERCEP_TEST_KEY }).run()
    await new ServerKeys(db, 'main', { SENDWIA_API_KEY: `${key}_baru` }).run()
    expect(saved()).toEqual({ sendwia: `${key}_baru`, chatgercep: null })
  })

  it('leaves keys pasted in the app alone when the server has none', async () => {
    await new ServerKeys(db, 'main', { SENDWIA_API_KEY: key, CHATGERCEP_KEY: CHATGERCEP_TEST_KEY }).run()
    await new ServerKeys(db, 'main', {}).run()
    expect(saved()).toEqual({ sendwia: key, chatgercep: CHATGERCEP_TEST_KEY })
  })

  it('records why a key was refused, still connects the other, and tries again a minute later', async () => {
    const works = sendwia.routes['GET /me']
    sendwia.routes['GET /me'] = errorResponse(401, 'invalid_api_key', { message: 'API key salah' })
    const keys = new ServerKeys(db, 'main', { SENDWIA_API_KEY: key, CHATGERCEP_KEY: CHATGERCEP_TEST_KEY })
    const start = new Date()
    keys.sync(start)
    expect(keys.busy).toBe(true)
    await vi.waitFor(() => expect(keys.busy).toBe(false))
    expect(getSettings(db).sendwiaLastError).toBe('API key salah')
    expect(saved()).toEqual({ sendwia: null, chatgercep: CHATGERCEP_TEST_KEY })

    sendwia.routes['GET /me'] = works
    keys.sync(new Date(start.getTime() + 30_000))
    expect(keys.busy).toBe(false)
    keys.sync(new Date(start.getTime() + 61_000))
    await vi.waitFor(() => expect(saved().sendwia).toBe(key))
    await vi.waitFor(() => expect(keys.busy).toBe(false))
    expect(getSettings(db).sendwiaLastError).toBeNull()
  })

  it('refuses something that is not a key without asking anyone', async () => {
    await new ServerKeys(db, 'main', { SENDWIA_API_KEY: 'sk-salah', CHATGERCEP_KEY: 'cgk_x' }).run()
    expect(getSettings(db)).toMatchObject({ sendwiaLastError: expect.stringContaining('SENDWIA_API_KEY'), chatgercepLastError: expect.stringContaining('CHATGERCEP_KEY') })
    expect(sendwia.requests).toEqual([])
  })
})
