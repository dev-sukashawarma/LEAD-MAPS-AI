import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/searches/keywords/route'
import type { KeywordContext } from '@/lib/ai/keywords'
import type { Db } from '@/lib/db/client'
import { conversations, leads, searches } from '@/lib/db/schema'
import { saveOutlet } from '@/lib/outlets/repo'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { testDb } from '../helpers/db'

const session = vi.hoisted(() => ({ db: null as unknown, ai: null as unknown }))
vi.mock('@/lib/db/client', async (original) => ({ ...(await original<typeof import('@/lib/db/client')>()), getDb: async () => session.db }))
vi.mock('@/lib/services', () => ({ getAiResponder: () => session.ai }))

let db: Db
let asked: KeywordContext[]
beforeEach(() => {
  session.db = db = testDb()
  asked = []
  session.ai = { suggestKeywords: async (c: KeywordContext) => (asked.push(c), { audience: 'x', keywords: [{ keyword: 'gym', why: 'y' }] }) }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

const ask = async (body: unknown) => {
  const res = await POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify(body) }))
  return { status: res.status, json: await res.json() }
}
const outlet = () => saveOutlet(db, { name: 'Suka Shawarma Tebet', address: 'Jl. Tebet Raya', country: 'ID', lat: -6.2, lng: 106.8, placeId: 'x' })

let n = 0
function lead(category: string, over: Partial<typeof leads.$inferInsert> = {}, replied?: boolean) {
  const row = db.insert(leads).values({ placeId: `p${++n}`, name: 'x', country: 'ID', category, ...over }).returning().get()
  if (replied !== undefined) db.insert(conversations).values({ leadId: row.id, lastInboundAt: replied ? new Date() : null }).run()
}

describe('POST /api/searches/keywords', () => {
  it('counts how each kind of place reacted, and what was searched around this outlet', async () => {
    const o = outlet()
    const search = (keyword: string, around: string | null) =>
      db.insert(searches).values({ keyword, country: 'ID', maxResults: 60, status: 'done', resultCount: 7, outlet: around ? { name: around, lat: 0, lng: 0 } : null }).returning().get().id
    const mine = search('kantor', o.name)
    search('sekolah', 'Outlet lain')
    search('bengkel', null)
    lead('Gym', { intent: 'interested', sourceSearchId: mine }, true)
    lead('Gym', { status: 'opted_out' }, false)
    lead('Sekolah', {}, false)
    lead('Kafe') // never messaged
    lead('Modal ventura', { kind: 'investor' }, true)

    expect(await ask({ goal: ' paket acara ', country: 'US', outletId: o.id, radiusKm: 3, avoid: ['klinik'] })).toMatchObject({ status: 200, json: { keywords: [{ keyword: 'gym' }] } })
    expect(asked[0]).toMatchObject({ goal: 'paket acara', country: 'ID', outlet: o.name, area: 'within 3 km of the outlet at Jl. Tebet Raya', avoid: ['klinik'], searched: [{ keyword: 'kantor', found: 7, saved: 1 }] })
    expect(asked[0].reactions).toEqual([
      { category: 'Gym', contacted: 2, replied: 1, interested: 1, optedOut: 1 },
      { category: 'Sekolah', contacted: 1, replied: 0, interested: 0, optedOut: 0 },
    ])
    expect(getSettings(db).searchGoal).toBe('paket acara')
  })

  it('asks what is offered only when it knows nothing at all', async () => {
    expect((await ask({ country: 'ID', city: 'Bandung' })).status).toBe(400)
    updateSettings(db, { aiInstructions: 'Kami supplier kopi' })
    expect((await ask({ country: 'ID', city: 'Bandung', district: 'Coblong' })).status).toBe(200)
    expect(asked[0]).toMatchObject({ brief: 'Kami supplier kopi', area: 'Kecamatan Coblong, Bandung', outlet: null })
  })

  it('explains an unknown outlet, a missing AI and a failing one without its raw error', async () => {
    expect((await ask({ goal: 'x', country: 'ID', outletId: 99 })).status).toBe(404)
    session.ai = null
    expect((await ask({ goal: 'x', country: 'ID' })).status).toBe(503)
    session.ai = { suggestKeywords: () => Promise.reject(new Error('AI error 401: sk-rahasia')) }
    const failed = await ask({ goal: 'x', country: 'ID' })
    expect(failed.status).toBe(502)
    expect(JSON.stringify(failed.json)).not.toContain('rahasia')
  })
})
