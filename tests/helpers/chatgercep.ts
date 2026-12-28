import { vi } from 'vitest'
import type { Db } from '@/lib/db/client'
import { encryptSecret } from '@/lib/email/secret'
import { updateSettings } from '@/lib/settings/repo'
import { TEST_SECRET } from './env'

export const CHATGERCEP_TEST_KEY = `cgk_abcd1234_${'R4h4s1a0'.repeat(4)}`

type Request = { method: string; url: string; headers: Record<string, string>; redirect?: string; body: any }
type Answer = Response | Record<string, unknown>
/** What ChatGercep answers to one `aksi`, or to "GET"; throw inside for a network error. */
export type ChatgercepRoute = Answer | ((req: Request) => Answer | Promise<Answer>)

export const refusal = (status: number, kode: string, pesan = `pesan ${kode}`) => Response.json({ galat: { kode, pesan } }, { status })
export const noAnswer = () => Promise.reject(new TypeError('fetch failed'))

/**
 * ChatGercep over a stubbed global fetch: a ready number that accepts everything, unless `routes` says otherwise.
 * Undo with vi.unstubAllGlobals(). Nothing ever leaves the machine.
 */
export function fakeChatgercep(routes: Record<string, ChatgercepRoute> = {}, wa = '628111') {
  const requests: Request[] = []
  /** Changed by a test while it runs, to change what ChatGercep answers. */
  const table: Record<string, ChatgercepRoute> = {
    GET: { ok: true, nomor: { wa, label: 'Toko Makmur' }, siap: true, alasan: null },
    ...routes,
  }
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const req: Request = {
      method: init.method ?? 'GET',
      url: String(input),
      headers: Object.fromEntries(new Headers(init.headers)),
      redirect: init.redirect,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    }
    requests.push(req)
    const route = table[req.body?.aksi ?? req.method] ?? { ok: true }
    const answer = typeof route === 'function' ? await route(req) : route
    return answer instanceof Response ? answer.clone() : Response.json(answer)
  })
  return { requests, routes: table, sent: (aksi: string) => requests.filter((r) => r.body?.aksi === aksi).map((r) => r.body) }
}

/** ChatGercep saved for the number with these digits, as the "Kelola nomor" panel would leave it. Needs stubLogin(). */
export function linkChatgercep(db: Db, wa = '628111', url = 'https://chatgercep.test') {
  updateSettings(db, { chatgercep: { url, keyEnc: encryptSecret(CHATGERCEP_TEST_KEY, TEST_SECRET), wa, label: 'Toko Makmur' } })
}
