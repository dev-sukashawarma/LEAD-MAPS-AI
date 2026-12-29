import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, PATCH, POST } from '@/app/api/shop/outreach/route'
import { GET as SEARCH_GET, POST as SEARCH_POST } from '@/app/api/shop/search/route'
import type { Db } from '@/lib/db/client'
import { campaigns, leads, outbox, searches, searchResults } from '@/lib/db/schema'
import { encryptSecret } from '@/lib/email/secret'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { workspaceDb } from '@/lib/workspaces'
import { stubLogin, TEST_SECRET } from '../helpers/env'
import { insertLead } from '../helpers/leads'
import { fakeSendwia, networkError, sendwiaTemplate } from '../helpers/sendwia'
import { linkWhatsApp } from '../helpers/wa'

const KEY = 'kunci-toko-untuk-tes-0123456789'
const BRIEF = 'Kamu admin Akbaralatas, tawarkan Robot Penjaga Review Google.'
const opened = globalThis as unknown as { __leadmapWorkspaceDbs?: Map<string, Db & { $client: { close(): void } }> }
let dir: string
let db: Db
let keys = 0
let sendwia: ReturnType<typeof fakeSendwia>

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'shop-'))
  stubLogin()
  vi.stubEnv('DATABASE_PATH', path.join(dir, 'leadmap.db'))
  vi.stubEnv('WA_HISTORY_KEY', KEY)
  vi.stubEnv('GOOGLE_PLACES_API_KEY', 'google-key')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  opened.__leadmapWorkspaceDbs = undefined
  db = workspaceDb('main')
  sendwia = fakeSendwia({ 'GET /templates': { data: [sendwiaTemplate({ name: 'lead_kenalan' }), sendwiaTemplate({ id: 45, name: 'followup_1' })] } })
  vi.stubGlobal('fetch', sendwia.fetch)
  updateSettings(db, { sendwiaApiKeyEnc: encryptSecret(`swk_live_shop_${++keys}`, TEST_SECRET) })
})
afterEach(() => {
  for (const d of opened.__leadmapWorkspaceDbs?.values() ?? []) d.$client.close()
  opened.__leadmapWorkspaceDbs = undefined
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

type Handler = (req: Request) => Response | Promise<Response>
async function call(handler: Handler, method: string, { search = '', body, key = KEY }: { search?: string; body?: unknown; key?: string | null } = {}) {
  const res = await handler(new Request(`http://localhost/api/shop${search}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: key ? { Authorization: `Bearer ${key}` } : {} }))
  return { status: res.status, json: await res.json() }
}
const batch = (over: Record<string, unknown> = {}) => ({ templateId: 44, variables: [{ field: 'name' }, { text: 'Robot Penjaga Review Google' }], instructions: BRIEF, ...over })
const connect = () => linkWhatsApp(db, '+628212638792', null, { providerId: 'acc_1' })

describe('sending from the shop', () => {
  it('needs the key for every command', async () => {
    connect()
    for (const [handler, method] of [[GET, 'GET'], [POST, 'POST'], [PATCH, 'PATCH'], [SEARCH_GET, 'GET'], [SEARCH_POST, 'POST']] as [Handler, string][]) {
      const body = method === 'GET' ? undefined : batch({ leadIds: [insertLead(db).id] })
      expect((await call(handler, method, { body, key: null })).status).toBe(401)
      expect((await call(handler, method, { body, key: `${KEY}x` })).status).toBe(401)
    }
    expect(db.select().from(outbox).all()).toEqual([])
    vi.stubEnv('WA_HISTORY_KEY', '')
    expect((await call(POST, 'POST', { body: batch() })).status).toBe(404)
  })

  it('shows what a batch needs: reachable businesses, lead templates, balance and the queue', async () => {
    connect()
    insertLead(db, { name: 'Kafe Senja', rating: 4.5, ratingCount: 120 })
    insertLead(db, { name: 'Sudah dihubungi', waStatus: 'contacted' })
    insertLead(db, { name: 'Dana Ventura', kind: 'investor' })
    const { json } = await call(GET, 'GET')
    expect(json.leads.map((l: { name: string }) => l.name)).toEqual(['Kafe Senja'])
    expect(json.templates.map((t: { name: string }) => t.name)).toEqual(['lead_kenalan'])
    expect(json).toMatchObject({ problem: null, balance: 75_000, status: { pending: 0, paused: false } })
    expect(JSON.stringify(json)).not.toContain('+9715') // the shop does not need phone numbers here

    const asked = sendwia.requests.length
    expect((await call(GET, 'GET', { search: '?part=status' })).json).toMatchObject({ status: { pending: 0 } })
    expect(sendwia.requests).toHaveLength(asked)
  })

  it('says why nothing can be sent', async () => {
    expect((await call(GET, 'GET')).json.problem).toMatch(/belum terhubung/)
    connect()
    sendwia.routes['GET /templates'] = () => { throw networkError() }
    expect((await call(GET, 'GET')).json).toMatchObject({ problem: expect.stringContaining('SendWia'), templates: [] })
  })

  it('queues each lead once, however often the request is repeated, and leaves the Inbox brief alone', async () => {
    connect()
    const leadIds = [insertLead(db).id, insertLead(db).id]
    expect(await call(POST, 'POST', { body: batch({ leadIds }) })).toMatchObject({ status: 201, json: { queued: 2, skipped: 0, status: { pending: 2 } } })
    expect((await call(POST, 'POST', { body: batch({ leadIds }) })).json).toMatchObject({ queued: 0, skipped: 2 })
    expect(db.select().from(outbox).all()).toHaveLength(2)
    expect(db.select().from(campaigns).all()[0]).toMatchObject({ instructions: BRIEF })
    expect(getSettings(db).aiInstructions).toBe('')
    expect(sendwia.to('POST /messages')).toEqual([]) // the worker sends, at its own pace
  })

  it('refuses an empty or oversized batch and an unapproved template', async () => {
    connect()
    const id = insertLead(db).id
    for (const over of [{}, { leadIds: [] }, { leadIds: Array.from({ length: 51 }, (_, i) => i + 1) }, { leadIds: [id], templateId: 99 }, { leadIds: [id], instructions: 'x' }, { leadIds: [id], variables: [{ field: 'name' }] }, { leadIds: [id], testPhone: '0812 3456 7890' }]) {
      expect((await call(POST, 'POST', { body: batch(over) })).status, JSON.stringify(over).slice(0, 60)).toBe(400)
    }
    expect(db.select().from(outbox).all()).toEqual([])
  })

  it('sends a test to the owner, not to one of our own numbers', async () => {
    connect()
    expect((await call(POST, 'POST', { body: batch({ testPhone: '0812 3456 7890' }) })).json).toMatchObject({ queued: 1 })
    expect(db.select().from(leads).get()).toMatchObject({ phoneE164: '+6281234567890', placeId: 'test-+6281234567890' })
    expect((await call(POST, 'POST', { body: batch({ testPhone: '08212638792' }) })).status).toBe(400)
  })

  it('pauses, resumes and limits sending', async () => {
    connect()
    updateSettings(db, { unlimitedDaily: true, sendAnytime: true })
    expect((await call(GET, 'GET', { search: '?part=status' })).json.status).toMatchObject({ dailyCap: null, hours: null })
    expect((await call(PATCH, 'PATCH', { body: { dailyCap: 20, startHour: 8, endHour: 17 } })).json.status).toMatchObject({ dailyCap: 20, hours: { start: 8, end: 17 }, paused: false })
    expect((await call(PATCH, 'PATCH', { body: { paused: true } })).json.status).toMatchObject({ paused: true, dailyCap: 20 })
    expect((await call(PATCH, 'PATCH', { body: { paused: false } })).json.status).toMatchObject({ paused: false, pauseReason: null })
    expect((await call(PATCH, 'PATCH', { body: { startHour: 17, endHour: 8 } })).status).toBe(400)
    expect((await call(PATCH, 'PATCH', { body: { aiInstructions: 'x' } })).status).toBe(400)
  })
})

describe('finding leads from the shop', () => {
  it('starts a search, shows the places WhatsApp can reach, and saves the chosen ones', async () => {
    expect((await call(SEARCH_GET, 'GET')).json.cities).toContain('Bekasi')
    expect((await call(SEARCH_POST, 'POST', { body: { keyword: 'kafe', city: 'Atlantis', maxResults: 20 } })).status).toBe(400)
    const { status, json } = await call(SEARCH_POST, 'POST', { body: { keyword: 'kafe', city: 'Bekasi', maxResults: 20 } })
    expect(status).toBe(201)
    expect((await call(SEARCH_GET, 'GET', { search: `?id=${json.id}` })).json).toMatchObject({ done: false, places: [] })

    const place = (placeId: string, phoneRaw: string | null) => ({ searchId: json.id, placeId, name: placeId, city: 'Bekasi', phoneRaw })
    db.insert(searchResults).values([place('hp', '0812-3456-7890'), place('kantor', '(021) 88991234'), place('tanpa', null), place('lama', '0813-3456-7890')]).run()
    insertLead(db, { placeId: 'lama' })
    db.update(searches).set({ status: 'done' }).where(eq(searches.id, json.id)).run()
    const found = (await call(SEARCH_GET, 'GET', { search: `?id=${json.id}` })).json
    expect(found).toMatchObject({ done: true, error: null, found: 4, known: 1 })
    expect(found.places.map((p: { placeId: string }) => p.placeId)).toEqual(['hp'])

    expect((await call(SEARCH_POST, 'POST', { body: { searchId: json.id, placeIds: ['hp'] } })).json).toEqual({ saved: 1 })
    expect(db.select().from(leads).where(eq(leads.placeId, 'hp')).get()).toMatchObject({ waStatus: 'new', phoneE164: '+6281234567890' })
  })

  it('explains a failed search and an unknown one', async () => {
    const { json } = await call(SEARCH_POST, 'POST', { body: { keyword: 'kafe', city: 'Bekasi', maxResults: 20 } })
    db.update(searches).set({ status: 'failed', error: JSON.stringify({ title: 'Kuota Google habis', detail: 'x' }) }).run()
    expect((await call(SEARCH_GET, 'GET', { search: `?id=${json.id}` })).json).toMatchObject({ done: true, error: 'Kuota Google habis' })
    expect((await call(SEARCH_GET, 'GET', { search: '?id=999' })).status).toBe(404)
  })
})
