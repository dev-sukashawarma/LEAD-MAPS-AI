import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSecret } from '@/lib/ai/config'
import type { Db } from '@/lib/db/client'
import { businesses } from '@/lib/sendwia/server-keys'
import { getSettings } from '@/lib/settings/repo'
import { connectedAccounts, listWaAccounts } from '@/lib/wa-accounts/repo'
import { SendwiaLink } from '@/worker/sendwia'
import { ServerKeys } from '@/worker/server-keys'
import { testDb } from '../helpers/db'
import { stubLogin } from '../helpers/env'
import { fakeSendwia, sendwiaAccount } from '../helpers/sendwia'

const MAIN_CG = `cgk_mainmain_${'a'.repeat(32)}`
const BUDI_CG = `cgk_budibudi_${'b'.repeat(32)}`
const MAIN_NUMBER = '6281100000001'
const BUDI_NUMBER = '6281100000002'

let n = 0
let shared: string
let sendwia: ReturnType<typeof fakeSendwia>
/** Which number each ChatGercep key belongs to; a missing one is an outage. */
let owners: Record<string, string>
beforeEach(() => {
  stubLogin()
  shared = `swk_live_bersama_${++n}`
  sendwia = fakeSendwia({
    // One SendWia account with the numbers of two businesses.
    'GET /accounts': { data: [sendwiaAccount({ id: 'acc_main', phone_number: MAIN_NUMBER }), sendwiaAccount({ id: 'acc_budi', phone_number: BUDI_NUMBER })] },
  })
  owners = { [MAIN_CG]: MAIN_NUMBER, [BUDI_CG]: BUDI_NUMBER }
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    if (!String(input).startsWith('https://chatgercep.com')) return sendwia.fetch(input as string, init)
    const wa = owners[new Headers(init?.headers).get('authorization')!.slice('Bearer '.length)]
    if (!wa) throw new TypeError('fetch failed')
    return Response.json({ ok: true, nomor: { wa, label: '' }, siap: true, alasan: null })
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function setEnv(business: string | undefined) {
  vi.stubEnv('SENDWIA_API_KEY', shared)
  vi.stubEnv('CHATGERCEP_KEY', MAIN_CG)
  vi.stubEnv('CHATGERCEP_URL', undefined)
  vi.stubEnv('BUSINESS_KEYS', business)
}
const phones = (db: Db) => connectedAccounts(db).map((a) => a.phone)

describe('BUSINESS_KEYS', () => {
  it('reads several businesses, in any order of parts', () => {
    expect(businesses({ BUSINESS_KEYS: ` TokoBudi = 0811-0000-0002, swk_live_a , ${BUDI_CG};\ntokosari=${MAIN_CG},swk_live_b,+62 811 3 ` })).toEqual([
      { workspace: 'tokobudi', number: BUDI_NUMBER, sendwia: 'swk_live_a', chatgercep: BUDI_CG, problem: null },
      { workspace: 'tokosari', number: '628113', sendwia: 'swk_live_b', chatgercep: MAIN_CG, problem: null },
    ])
    expect(businesses({})).toEqual([])
  })

  it('reports what is wrong without repeating it, and never takes over the main workspace', () => {
    const problem = (entry: string) => businesses({ BUSINESS_KEYS: entry })[0]?.problem
    expect(problem(`budi=${BUDI_NUMBER},swk_live_a,rahasia-salah`)).toMatch(/bukan nomor/)
    expect(problem(`budi=${BUDI_NUMBER},swk_live_a,rahasia-salah`)).not.toContain('rahasia')
    expect(problem('budi=swk_live_a')).toMatch(/nomor/)
    expect(problem(`budi=${BUDI_NUMBER}`)).toMatch(/swk_/)
    expect(businesses({ BUSINESS_KEYS: 'a1=628111111,swk_x;a2=628111111,swk_y' }).map((b) => b.problem)).toEqual([null, expect.stringContaining('bisnis lain')])
    expect(businesses({ BUSINESS_KEYS: `main=${BUDI_NUMBER},swk_live_a;${BUDI_NUMBER},swk_live_a` })).toEqual([])
  })
})

describe('two businesses on one SendWia account', () => {
  it('each get only their own number, key and ChatGercep, and keep it that way', async () => {
    setEnv(`budi=${BUDI_NUMBER},${shared},${BUDI_CG}`)
    const [main, budi, other] = [testDb(), testDb(), testDb()]
    await new ServerKeys(main, 'main').run()
    await new ServerKeys(budi, 'budi').run()
    await new ServerKeys(other, 'lain').run()
    // The regular refresh, a minute later.
    await new SendwiaLink(main, 'main').run(sendwia.api, new Date())
    await new SendwiaLink(budi, 'budi').run(sendwia.api, new Date())

    expect(phones(main)).toEqual([`+${MAIN_NUMBER}`])
    expect(phones(budi)).toEqual([`+${BUDI_NUMBER}`])
    expect(getSettings(main).chatgercep?.wa).toBe(MAIN_NUMBER)
    expect(getSettings(budi).chatgercep?.wa).toBe(BUDI_NUMBER)
    expect(getSettings(other)).toMatchObject({ sendwiaApiKeyEnc: null, chatgercep: null })
    expect(new ServerKeys(budi, 'budi').holdOpeners).toBe(false)
  })

  it('takes a number away from the main workspace once it is given to a business', async () => {
    setEnv(undefined)
    const main = testDb()
    await new ServerKeys(main, 'main').run()
    expect(phones(main)).toHaveLength(2)
    setEnv(`budi=${BUDI_NUMBER},${shared},${BUDI_CG}`)
    await new SendwiaLink(main, 'main').run(sendwia.api, new Date())
    expect(phones(main)).toEqual([`+${MAIN_NUMBER}`])
    expect(listWaAccounts(main)[1].error).toMatch(/bisnis lain/)
  })

  it('refuses a number that is not in the SendWia account', async () => {
    setEnv(`budi=6289999999999,${shared},${BUDI_CG}`)
    const budi = testDb()
    await new ServerKeys(budi, 'budi').run()
    expect(getSettings(budi)).toMatchObject({ sendwiaApiKeyEnc: null, sendwiaLastError: expect.stringContaining('+6289999999999') })
  })

  it('holds openers while ChatGercep is unreachable or its key is another number\'s, then lets them go', async () => {
    setEnv(`budi=${BUDI_NUMBER},${shared},${BUDI_CG}`)
    const budi = testDb()
    const keys = new ServerKeys(budi, 'budi')
    delete owners[BUDI_CG]
    await keys.run()
    expect(phones(budi)).toHaveLength(1)
    expect(keys.holdOpeners).toBe(true)

    owners[BUDI_CG] = MAIN_NUMBER
    await keys.run()
    expect(keys.holdOpeners).toBe(true)
    expect(getSettings(budi).chatgercepLastError).toContain(`+${MAIN_NUMBER}`)

    owners[BUDI_CG] = BUDI_NUMBER
    await keys.run()
    expect(keys.holdOpeners).toBe(false)
    expect(getSettings(budi).chatgercepLastError).toBeNull()
  })

  it('holds openers of an entry with a mistake, and says so', async () => {
    setEnv(`budi=${BUDI_NUMBER},${shared},cgk-salah-ketik`)
    const budi = testDb()
    const keys = new ServerKeys(budi, 'budi')
    await keys.run()
    expect(keys.holdOpeners).toBe(true)
    expect(getSettings(budi).sendwiaLastError).toMatch(/BUSINESS_KEYS.*budi/)
    expect(sendwia.requests).toEqual([])
  })

  it('disconnects a business that was taken off the server, but not a key pasted in the app', async () => {
    setEnv(`budi=${BUDI_NUMBER},${shared},${BUDI_CG}`)
    const budi = testDb()
    await new ServerKeys(budi, 'budi').run()
    expect(openSecret(getSettings(budi).sendwiaApiKeyEnc)).toBe(shared)
    setEnv(undefined)
    await new ServerKeys(budi, 'budi').run()
    expect(getSettings(budi)).toMatchObject({ sendwiaApiKeyEnc: null, chatgercep: null, whatsappFromServer: false })
    expect(phones(budi)).toEqual([])

    const { connectSendwia } = await import('@/lib/sendwia/connection')
    await connectSendwia(budi, shared, 'budi')
    await new ServerKeys(budi, 'budi').run()
    expect(openSecret(getSettings(budi).sendwiaApiKeyEnc)).toBe(shared)
  })
})
