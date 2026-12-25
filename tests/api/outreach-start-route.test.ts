import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/outreach/start/route'
import { GET as GET_TEMPLATES } from '@/app/api/whatsapp/templates/route'
import type { Db } from '@/lib/db/client'
import { campaigns, outbox } from '@/lib/db/schema'
import { encryptSecret } from '@/lib/email/secret'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { testDb } from '../helpers/db'
import { stubLogin, TEST_SECRET } from '../helpers/env'
import { insertLead } from '../helpers/leads'
import { fakeSendwia, networkError, sendwiaTemplate } from '../helpers/sendwia'
import { linkWhatsApp } from '../helpers/wa'

const session = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@/lib/db/client', async (original) => ({ ...(await original<typeof import('@/lib/db/client')>()), getDb: async () => session.db }))

let keys = 0
let db: Db
let sendwia: ReturnType<typeof fakeSendwia>

beforeEach(() => {
  stubLogin()
  session.db = db = testDb()
  sendwia = fakeSendwia()
  vi.stubGlobal('fetch', sendwia.fetch)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  updateSettings(db, { sendwiaApiKeyEnc: encryptSecret(`swk_live_route_${++keys}`, TEST_SECRET) })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const BRIEF = 'Saya Dimas dari Kopi Nusantara, tawarkan sampel gratis.'

async function start(over: Record<string, unknown> = {}) {
  const body = { leadIds: [insertLead(db).id], instructions: BRIEF, templateId: 44, variables: [{ field: 'name' }, { text: 'Bandung' }], ...over }
  const res = await POST(new Request('http://localhost/api/outreach/start', { method: 'POST', body: JSON.stringify(body) }))
  return { status: res.status, json: await res.json() }
}

/** Nothing was queued or remembered. */
const untouched = () => db.select().from(campaigns).all().length === 0 && getSettings(db).aiInstructions === ''

describe('POST /api/outreach/start', () => {
  it('queues the leads with the template as Meta has it now, and sends nothing yet', async () => {
    const account = linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' })
    expect(await start()).toMatchObject({ status: 201, json: { queued: 1, skipped: 0 } })
    expect(sendwia.requests.map((r) => [r.method, r.path, r.query.from])).toEqual([['GET', '/templates', 'acc_1']])
    expect(db.select().from(campaigns).get()).toMatchObject({
      template: { id: 44, name: 'perkenalan', language: 'id', body: sendwiaTemplate().body, keys: ['var1', 'var2'] },
      variableMap: [{ field: 'name' }, { text: 'Bandung' }],
      instructions: BRIEF,
    })
    expect(db.select().from(outbox).get()).toMatchObject({ status: 'pending', waAccountId: account.id })
    expect(getSettings(db).aiInstructions).toBe(BRIEF)
  })

  it('shares the leads between all numbers, if each can send the template', async () => {
    const [a, b] = [linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' }), linkWhatsApp(db, '+628222', null, { providerId: 'acc_2' })]
    const leadIds = [1, 2, 3].map(() => insertLead(db).id)
    expect((await start({ leadIds, waAccountId: 'all' })).status).toBe(201)
    expect(db.select().from(outbox).all().map((o) => o.waAccountId)).toEqual([a.id, b.id, a.id])

    sendwia.routes['GET /templates'] = (req) => ({ data: req.query.from === 'acc_1' ? [sendwiaTemplate()] : [] })
    expect(await start({ waAccountId: 'all' })).toMatchObject({ status: 400, json: { error: expect.stringContaining('belum disetujui Meta') } })
    expect((await start({ waAccountId: a.id })).status).toBe(201)
  })

  it.each<[string, Record<string, unknown>, string]>([
    ['no leads', { leadIds: [] }, 'minimal satu lead'],
    ['a brief that says nothing', { instructions: 'jual kopi' }, 'arahan'],
    ['no template', { templateId: undefined }, 'Pilih template'],
    ['a template Meta did not approve', { templateId: 45 }, 'belum disetujui Meta'],
    ['a missing variable', { variables: [{ field: 'name' }] }, 'semua variabel'],
    ['an empty variable', { variables: [{ field: 'name' }, { text: ' ' }] }, ''],
    ['a field that is not meant for messages', { variables: [{ field: 'name' }, { field: 'phoneE164' }] }, ''],
  ])('refuses %s', async (_name, over, error) => {
    linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' })
    const res = await start(over)
    expect(res.status).toBe(400)
    expect(res.json.error).toContain(error)
    expect(untouched()).toBe(true)
  })

  it('refuses a template this app cannot fill in', async () => {
    linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' })
    sendwia.routes['GET /templates'] = { data: [sendwiaTemplate({ cards: [{}] })] }
    expect(await start()).toMatchObject({ status: 400, json: { error: expect.stringContaining('carousel') } })
    expect(untouched()).toBe(true)
  })

  it('refuses a number that is offline, and a workspace without a key', async () => {
    const offline = linkWhatsApp(db, '+628222', null, { providerId: 'acc_2', status: 'disconnected' })
    expect((await start({ waAccountId: offline.id })).status).toBe(400)
    expect((await start()).status).toBe(400)
    linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' })
    updateSettings(db, { sendwiaApiKeyEnc: null })
    expect((await start()).status).toBe(400)
    expect(sendwia.requests).toHaveLength(0)
    expect(untouched()).toBe(true)
  })

  it('says SendWia could not be asked, instead of queueing unchecked', async () => {
    linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' })
    sendwia.routes['GET /templates'] = () => Promise.reject(networkError())
    expect((await start()).status).toBe(502)
    expect(untouched()).toBe(true)
  })
})

describe('GET /api/whatsapp/templates', () => {
  const list = async (query = '') => {
    const res = await GET_TEMPLATES(new Request(`http://localhost/api/whatsapp/templates${query}`))
    return { status: res.status, json: await res.json() }
  }

  it('lists the templates of the chosen numbers, also those that cannot be used, with the reason', async () => {
    linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' })
    linkWhatsApp(db, '+628222', null, { providerId: 'acc_2' })
    sendwia.routes['GET /templates'] = { data: [sendwiaTemplate(), sendwiaTemplate({ id: 45, cards: [{}] })] }
    expect(await list('?from=all')).toMatchObject({ status: 200, json: [{ id: 44, unsupported: null }, { id: 45, unsupported: expect.any(String) }] })
    expect(sendwia.requests.map((r) => r.query.from)).toEqual(['acc_1', 'acc_2'])
  })

  it('explains itself without a number and when SendWia is down', async () => {
    expect((await list()).status).toBe(400)
    linkWhatsApp(db)
    sendwia.routes['GET /templates'] = () => Promise.reject(networkError())
    expect((await list()).status).toBe(502)
  })
})
