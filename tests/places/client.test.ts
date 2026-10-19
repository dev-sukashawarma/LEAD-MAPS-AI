import { describe, expect, it } from 'vitest'
import { createPlacesClient, PlacesApiError, PLACES_FIELD_MASK } from '@/lib/places/client'
import type { TextSearchRequest } from '@/lib/places/types'

function fakeFetch(responses: Array<{ status: number; body: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const r = responses.shift()
    if (!r) throw new Error('unexpected fetch')
    return new Response(JSON.stringify(r.body), { status: r.status })
  }) as unknown as typeof fetch
  return { fn, calls }
}

const req: TextSearchRequest = {
  textQuery: 'charcoal in Dubai',
  regionCode: 'AE',
  languageCode: 'id',
  pageSize: 20,
}
const noSleep = async () => {}

describe('createPlacesClient', () => {
  it('posts the request with key and field mask', async () => {
    const f = fakeFetch([{ status: 200, body: { places: [{ id: 'p1' }], nextPageToken: 't' } }])
    const client = createPlacesClient({ apiKey: 'KEY', fetch: f.fn, sleep: noSleep })
    const res = await client.textSearch(req)
    expect(res).toEqual({ places: [{ id: 'p1' }], nextPageToken: 't' })
    expect(f.calls[0].url).toBe('https://places.googleapis.com/v1/places:searchText')
    const headers = f.calls[0].init.headers as Record<string, string>
    expect(headers['X-Goog-Api-Key']).toBe('KEY')
    expect(headers['X-Goog-FieldMask']).toBe(PLACES_FIELD_MASK)
    expect(JSON.parse(f.calls[0].init.body as string)).toEqual(req)
  })

  it('retries on 429 and 5xx', async () => {
    const f = fakeFetch([
      { status: 429, body: {} },
      { status: 503, body: {} },
      { status: 200, body: { places: [] } },
    ])
    const client = createPlacesClient({ apiKey: 'KEY', fetch: f.fn, sleep: noSleep })
    await expect(client.textSearch(req)).resolves.toEqual({ places: [] })
    expect(f.calls).toHaveLength(3)
  })

  it('throws immediately on 400', async () => {
    const f = fakeFetch([{ status: 400, body: { error: 'bad' } }])
    const client = createPlacesClient({ apiKey: 'KEY', fetch: f.fn, sleep: noSleep })
    await expect(client.textSearch(req)).rejects.toBeInstanceOf(PlacesApiError)
    expect(f.calls).toHaveLength(1)
  })

  it('gives up after the retry budget', async () => {
    const f = fakeFetch([
      { status: 500, body: {} },
      { status: 500, body: {} },
      { status: 500, body: {} },
    ])
    const client = createPlacesClient({ apiKey: 'KEY', fetch: f.fn, sleep: noSleep })
    await expect(client.textSearch(req)).rejects.toMatchObject({ status: 500 })
    expect(f.calls).toHaveLength(3)
  })
})