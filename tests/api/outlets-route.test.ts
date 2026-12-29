import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DELETE } from '@/app/api/outlets/[id]/route'
import { GET as LOOKUP } from '@/app/api/outlets/lookup/route'
import { GET, POST } from '@/app/api/outlets/route'
import { POST as SEARCH } from '@/app/api/searches/route'
import type { Db } from '@/lib/db/client'
import { getSearchWithResults, runSearchJob } from '@/lib/searches/run'
import { testDb } from '../helpers/db'

const session = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@/lib/db/client', async (original) => ({ ...(await original<typeof import('@/lib/db/client')>()), getDb: async () => session.db }))

let db: Db
let google: ReturnType<typeof vi.fn>
let n = 0
beforeEach(() => {
  session.db = db = testDb()
  vi.stubEnv('GOOGLE_PLACES_API_KEY', `kunci-google-tes-${++n}`)
  google = vi.fn(async () => Response.json({ places: [] }))
  vi.stubGlobal('fetch', google)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const read = async (res: Response) => ({ status: res.status, json: await res.json() })
const post = (handler: (r: Request) => Promise<Response>, body: unknown) => handler(new Request('http://localhost', { method: 'POST', body: JSON.stringify(body) })).then(read)
const lookup = (q: string) => LOOKUP(new Request(`http://localhost/?${new URLSearchParams({ q, country: 'ID' })}`)).then(read)
const tebet = { name: 'Suka Shawarma Tebet', address: 'Jl. Tebet Raya', country: 'ID', lat: -6.2263, lng: 106.8584, placeId: 'gp-tebet' }

describe('outlets', () => {
  it('saves an outlet once, lists and removes it', async () => {
    const first = await post(POST, tebet)
    expect(first).toMatchObject({ status: 201, json: tebet })
    expect((await post(POST, { ...tebet, name: 'Tebet baru' })).json.id).toBe(first.json.id)
    expect((await read(await GET())).json).toMatchObject([{ name: 'Tebet baru' }])
    expect((await post(POST, { ...tebet, lat: 200 })).status).toBe(400)
    const params = { params: Promise.resolve({ id: String(first.json.id) }) }
    expect((await DELETE(new Request('http://localhost'), params)).status).toBe(200)
    expect((await DELETE(new Request('http://localhost'), params)).status).toBe(404)
  })

  it('looks outlets up at Google, and reads coordinates without asking', async () => {
    google.mockResolvedValueOnce(
      Response.json({
        places: [
          { id: 'gp-tebet', displayName: { text: 'Suka Shawarma Tebet' }, formattedAddress: 'Jl. Tebet Raya', location: { latitude: -6.2263, longitude: 106.8584 }, addressComponents: [{ longText: 'Indonesia', shortText: 'ID', types: ['country'] }] },
          { id: 'tanpa-lokasi' },
        ],
      }),
    )
    expect(await lookup('suka shawarma tebet')).toEqual({ status: 200, json: [tebet] })
    expect(google).toHaveBeenCalledTimes(1)
    expect((await lookup('-6.2088, 106.8456')).json).toMatchObject([{ lat: -6.2088, lng: 106.8456, placeId: null }])
    expect((await lookup('https://maps.app.goo.gl/abc')).status).toBe(400)
    expect((await lookup('ab')).status).toBe(400)
    expect(google).toHaveBeenCalledTimes(1)
  })

  it('says what is wrong when Google refuses, without its raw answer', async () => {
    google.mockResolvedValueOnce(new Response('PERMISSION_DENIED rahasia', { status: 403 }))
    const res = await lookup('suka shawarma')
    expect(res).toMatchObject({ status: 502, json: { error: expect.stringContaining('API key Google ditolak') } })
    expect(JSON.stringify(res)).not.toContain('rahasia')
  })
})

describe('a search around an outlet', () => {
  const start = (over: Record<string, unknown>) => post(SEARCH, { kind: 'business', keyword: 'kantor, sekolah', country: 'US', maxResults: 60, radiusKm: 2, ...over })

  it('checks the outlet, the radius, and that no city is given too', async () => {
    const { json: outlet } = await post(POST, tebet)
    expect((await start({ outletId: 999 })).json.error).toContain('Outlet tidak ditemukan')
    expect((await start({ outletId: outlet.id, radiusKm: 10 })).status).toBe(400)
    expect((await start({ outletId: outlet.id, radiusKm: null })).status).toBe(400)
    expect((await start({ outletId: outlet.id, city: 'Jakarta' })).status).toBe(400)
    // A city keeps its own, larger choices.
    expect((await start({ country: 'ID', city: 'Jakarta', radiusKm: 2 })).status).toBe(400)
  })

  it('runs to the end, also when the outlet is removed before it starts', async () => {
    const { json: outlet } = await post(POST, tebet)
    const { status, json } = await start({ outletId: outlet.id })
    expect(status).toBe(201)
    await DELETE(new Request('http://localhost'), { params: Promise.resolve({ id: String(outlet.id) }) })
    const asked: string[] = []
    await runSearchJob(db, json.id, {
      loadCities: () => [],
      places: {
        textSearch: async (req) => {
          asked.push(req.textQuery)
          return { places: [{ id: `p-${req.textQuery}`, displayName: { text: req.textQuery }, location: { latitude: -6.2263, longitude: 106.859 } }] }
        },
      },
    })
    expect(asked).toEqual(['kantor', 'sekolah'])
    const done = getSearchWithResults(db, json.id)!
    // The country is the outlet's: phone numbers are read with it.
    expect(done.search).toMatchObject({ status: 'done', resultCount: 2, country: 'ID', city: null, radiusM: 2000, outlet: { name: tebet.name, lat: tebet.lat, lng: tebet.lng } })
    expect(done.results.map((r) => r.name)).toEqual(['kantor', 'sekolah'])
  })
})
