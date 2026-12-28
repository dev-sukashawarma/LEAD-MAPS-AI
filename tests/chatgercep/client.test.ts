import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHATGERCEP_KEY, chatgercepUrl, createChatgercepApi, type ChatgercepError } from '@/lib/chatgercep/client'
import { CHATGERCEP_TEST_KEY, fakeChatgercep, noAnswer, refusal, type ChatgercepRoute } from '../helpers/chatgercep'

let quiet: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function client(routes: Record<string, ChatgercepRoute> = {}) {
  const chatgercep = fakeChatgercep(routes)
  return { ...chatgercep, api: createChatgercepApi({ url: 'https://chatgercep.test', key: CHATGERCEP_TEST_KEY }) }
}
const failure = (p: Promise<unknown>) => p.then(() => Promise.reject(new Error('should have failed')), (err) => err as ChatgercepError)

describe('chatgercepUrl', () => {
  it.each([
    ['https://chatgercep.com', 'https://chatgercep.com'],
    [' chatgercep.com/dashboard ', 'https://chatgercep.com'],
    ['http://localhost:3100', 'http://localhost:3100'],
    ['http://127.0.0.1:3100/', 'http://127.0.0.1:3100'],
    ['http://chatgercep.com', null],
    ['http://localhost.evil.com', null],
    ['http://192.168.1.5', null],
    ['ftp://chatgercep.com', null],
    ['javascript:alert(1)', null],
    ['https://user:pass@chatgercep.com', null],
    ['', null],
  ])('%s -> %s', (raw, url) => expect(chatgercepUrl(raw)).toBe(url))
})

describe('ChatGercep client', () => {
  it('sends the key as a bearer token to one address only', async () => {
    const { api, requests } = client()
    expect(CHATGERCEP_KEY.test(CHATGERCEP_TEST_KEY)).toBe(true)
    expect(await api.status()).toEqual({ wa: '628111', label: 'Toko Makmur', ready: true, reason: null })
    await api.pause('62812', 60)
    expect(requests).toMatchObject([
      { method: 'GET', url: 'https://chatgercep.test/api/konteks-chat', body: undefined },
      { method: 'POST', url: 'https://chatgercep.test/api/konteks-chat', body: { aksi: 'jeda', telepon: '62812', menit: 60 } },
    ])
    expect(requests.every((r) => r.headers.authorization === `Bearer ${CHATGERCEP_TEST_KEY}` && r.redirect === 'manual')).toBe(true)
  })

  it('writes every action as the contract says', async () => {
    const { api, requests } = client()
    const at = new Date('2026-10-19T06:00:00.900Z')
    await api.register({ id: 'id-1', telepon: '62812', teks: 'Halo', usaha: 'Toko', isian: ['Robot'] })
    await api.confirm('id-1', at, 'wamid.1')
    await api.confirm('id-1', at)
    await api.cancel('id-1')
    await api.resume('62812')
    expect(requests.map((r) => r.body)).toEqual([
      { aksi: 'daftar', sumber: 'leads', id: 'id-1', telepon: '62812', teks: 'Halo', usaha: 'Toko', isian: ['Robot'] },
      { aksi: 'terkirim', id: 'id-1', pada: 1_792_389_600, pesan_id: 'wamid.1' },
      { aksi: 'terkirim', id: 'id-1', pada: 1_792_389_600 },
      { aksi: 'batal', id: 'id-1' },
      { aksi: 'lanjut', telepon: '62812' },
    ])
  })

  it.each([
    ['a refused key', refusal(401, 'kunci_tidak_sah', 'Kunci dicabut'), 'kunci_tidak_sah', 'Kunci dicabut'],
    ['a refused key without a code', new Response('', { status: 401 }), 'kunci_tidak_sah', 'Kunci ChatGercep ditolak'],
    ['a number that is not ready', refusal(409, 'nomor_tidak_siap', 'Bot dimatikan'), 'nomor_tidak_siap', 'Bot dimatikan'],
    ['too many requests', refusal(429, 'terlalu_sering'), 'terlalu_sering', 'pesan terlalu_sering'],
    ['a crash behind a proxy', new Response('<h1>Bad gateway</h1>', { status: 502 }), 'galat_server', 'ChatGercep sedang bermasalah (502)'],
    ['an address without this route', new Response('not found', { status: 404 }), 'jawaban_tidak_dikenal', 'Alamat ini tidak menjawab seperti ChatGercep (404)'],
    ['a redirect', new Response(null, { status: 302, headers: { location: 'https://lain.test' } }), 'jawaban_tidak_dikenal', 'Alamat ini tidak menjawab seperti ChatGercep (302)'],
    ['a login page that says 200', new Response('<html>', { status: 200 }), 'jawaban_tidak_dikenal', 'Alamat ini tidak menjawab seperti ChatGercep (200)'],
    ['no answer', noAnswer, 'tidak_terjangkau', 'ChatGercep tidak bisa dihubungi'],
  ] as const)('names %s', async (_name, route, code, message) => {
    const { api } = client({ GET: route as ChatgercepRoute })
    expect(await failure(api.status())).toMatchObject({ name: 'ChatgercepError', code, message })
  })

  it('gives up after five seconds and never writes the key to the log', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const { api } = client({ GET: noAnswer })
    await failure(api.status())
    expect(timeout).toHaveBeenCalledWith(5_000)
    expect(quiet).toHaveBeenCalled()
    expect(JSON.stringify(quiet.mock.calls.map((c: unknown[]) => c.map(String)))).not.toContain(CHATGERCEP_TEST_KEY)
  })
})
