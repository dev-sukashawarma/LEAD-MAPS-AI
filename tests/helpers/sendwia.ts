import { createHmac } from 'node:crypto'
import { createSendwiaApi, type SendwiaAccount, type SendwiaInbound, type SendwiaTemplate } from '@/lib/sendwia/api'

export type SendwiaRequest = {
  method: string
  /** Without the /api/v2 prefix. */
  path: string
  url: URL
  query: Record<string, string>
  headers: Record<string, string>
  body: any
  form: FormData | null
}

type Answer = Response | Record<string, unknown>
/** A fixed JSON answer, or a function of the request; throw inside it for a network error. */
export type SendwiaRoute = Answer | ((req: SendwiaRequest) => Answer | Promise<Answer>)

export const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** SendWia's error envelope. */
export const errorResponse = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  jsonResponse(status, { error: { code, message: `error ${code}`, request_id: 'req_test', ...extra } })

export const networkError = () => new TypeError('fetch failed')

export function sendwiaAccount(over: Partial<SendwiaAccount> = {}): SendwiaAccount {
  return { id: 'acc_1', name: 'Toko Makmur', phone_number: '6285717054445', gateway: 'official', status: 'connected', meta_status: 'CONNECTED', ...over }
}

export function sendwiaTemplate(over: Partial<SendwiaTemplate> = {}): SendwiaTemplate {
  return {
    id: 44,
    gateway: 'official',
    name: 'perkenalan',
    language: 'id',
    category: 'MARKETING',
    status: 'APPROVED',
    body: 'Halo {{var1}}, kami supplier di {{var2}}. Boleh kirim katalog?',
    variables: [
      { position: 1, key: 'var1', example: 'Budi' },
      { position: 2, key: 'var2', example: 'Bandung' },
    ],
    header: null,
    footer: 'Balas STOP untuk berhenti',
    buttons: [],
    ...over,
  }
}

export function sendwiaInbound(over: Partial<SendwiaInbound> = {}): SendwiaInbound {
  return {
    account_id: 'acc_1',
    from: '6281234500000',
    type: 'text',
    text: 'Halo, ini jual apa?',
    media_url: null,
    message_id: 'wamid.in1',
    received_at: '2026-10-19T06:00:00.000Z',
    ...over,
  }
}

/**
 * SendWia over a stubbed fetch: records every request and answers from `routes` ("GET /accounts"), or
 * with a working account that has one official number. Nothing ever leaves the machine.
 */
export function fakeSendwia(routes: Record<string, SendwiaRoute> = {}) {
  const requests: SendwiaRequest[] = []
  let sent = 0
  let hooks = 0
  const defaults: Record<string, SendwiaRoute> = {
    'GET /me': { data: { account: { name: 'Toko Makmur' }, livemode: true, balance: { amount: 75_000, currency: 'IDR' } } },
    'GET /accounts': { data: [sendwiaAccount()] },
    'GET /templates': { data: { object: 'list', data: [sendwiaTemplate()] } },
    'GET /messages': { data: [], has_more: false, next_cursor: null },
    'GET /messages/inbound': { data: [], has_more: false, next_cursor: null },
    'POST /messages': () => ({ data: { object: 'message', id: `msg_${++sent}`, status: 'sent', message_id: `wamid.s${sent}` } }),
    'POST /media': (req) => ({ data: { url: `https://media.sendwia.com/${(req.form?.get('file') as File).name}` } }),
    'POST /webhooks': (req) => ({ data: { id: `wbs_${++hooks}`, url: req.body.url, initial_secret: `whsec_${hooks}` } }),
  }
  /** Changed by a test while it runs, to change what SendWia answers. */
  const table: Record<string, SendwiaRoute> = { ...defaults, ...routes }

  const fetchImpl = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input)
    const req: SendwiaRequest = {
      method: init.method ?? 'GET',
      path: url.pathname.replace(/^\/api\/v2/, ''),
      url,
      query: Object.fromEntries(url.searchParams),
      headers: Object.fromEntries(new Headers(init.headers)),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      form: init.body instanceof FormData ? init.body : null,
    }
    requests.push(req)
    const hook = req.path.match(/^\/webhooks\/(.+)$/)?.[1]
    const route =
      table[`${req.method} ${req.path}`] ??
      (req.method === 'DELETE' ? { data: { deleted: true } } : hook ? { data: { id: hook, status: 'active' } } : errorResponse(404, 'not_found'))
    const answer = typeof route === 'function' ? await route(req) : route
    return answer instanceof Response ? answer.clone() : jsonResponse(200, answer)
  }) as typeof fetch

  return {
    api: createSendwiaApi({ apiKey: 'swk_test_fake', baseUrl: 'https://sendwia.test', fetch: fetchImpl }),
    fetch: fetchImpl,
    requests,
    routes: table,
    /** Requests to one endpoint, such as "POST /messages". */
    to: (endpoint: string) => requests.filter((r) => `${r.method} ${r.path}` === endpoint),
  }
}

/** X-SendWia-Signature for a webhook body; several secrets while one is being rotated. */
export function signSendwia(body: string, secrets: string | string[], t = 1_792_555_000): string {
  const v1 = [secrets].flat().map((s) => `v1=${createHmac('sha256', s).update(`${t}.${body}`).digest('hex')}`)
  return [`t=${t}`, ...v1].join(',')
}
