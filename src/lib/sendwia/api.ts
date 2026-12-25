import { randomUUID } from 'node:crypto'

/**
 * SendWia REST API v2 (https://app.sendwia.com/developer/docs): the only way this app talks to
 * WhatsApp. SendWia is a Meta Tech Provider; this app uses its official gateway (Meta Cloud API) only.
 */
const DEFAULT_BASE_URL = 'https://api.sendwia.com'
const TIMEOUT_MS = 30_000

/** A failed SendWia request. Branch on `code`, never on the message text (it may change). */
export class SendwiaError extends Error {
  /** An earlier try of this very request got lost, so it may have gone through although this answer says no. */
  maybeDelivered = false

  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** False: the same request will never succeed. True: it may work later. */
    readonly retriable = false,
    /** Seconds to wait before trying again, when SendWia says so. */
    readonly retryAfter: number | null = null,
    readonly requestId: string | null = null,
    /** Meta's own error code, when the failure came from Meta. */
    readonly providerCode: number | undefined = undefined,
  ) {
    super(message)
    this.name = 'SendwiaError'
  }
}

export type SendwiaAccount = {
  id: string
  name: string | null
  phone_number: string | null
  gateway: 'official' | 'unofficial'
  status: string
  meta_status: string | null
}

export type SendwiaTemplate = {
  id: number
  gateway: string
  name: string
  language: string | null
  category: string | null
  status: string | null
  body: string | null
  variables?: { position: number; key: string; example: string | null }[] | null
  header?: { format: string; text?: string | null; media_url?: string | null; media_required?: boolean } | null
  footer?: string | null
  buttons?: { type: string; text?: string | null; url?: string | null }[] | null
  cards?: unknown[] | null
}

/** An inbound message, as the webhook and GET /messages/inbound describe it. */
export type SendwiaInbound = {
  account_id: string
  from: string
  type: string
  text?: string | null
  media_url?: string | null
  message_id: string
  received_at?: string | null
  chat_type?: string | null
  group_id?: string | null
  location?: { name?: string | null; address?: string | null } | null
}

export type SendwiaOutbound = {
  /** SendWia's own id (msg_..., out_...); message_id is WhatsApp's. */
  id?: string
  message_id: string | null
  status: string
  error?: unknown
}

/** A reply written outside this app: by an agent in the SendWia dashboard, or typed on the phone. */
export type SendwiaOwnMessage = {
  id?: string
  account_id?: string
  to?: string
  message_id?: string | null
  type?: string
  text?: string | null
  sent_at?: string | null
}

export type SendwiaWebhook = { id: string; url: string; status?: string; initial_secret?: string }

export type SendwiaContext = {
  account: { name: string | null }
  livemode: boolean
  balance: { amount: number; currency: string } | null
}

type Page<T> = { items: T[]; nextCursor: string | null }
type Query = Record<string, string | number | undefined>
type RequestOptions = { query?: Query; body?: unknown; form?: FormData; idempotencyKey?: string }

export type SendwiaApi = ReturnType<typeof createSendwiaApi>

/** Failures where the request may or may not have arrived: safe to repeat with the same Idempotency-Key. */
const AMBIGUOUS_STATUSES = new Set([502, 503, 504])

type ErrorBody = {
  error?: {
    code?: string
    message?: string
    retriable?: boolean
    retry_after?: number | null
    request_id?: string | null
    provider_code?: number | string | null
  }
}

function toError(status: number, json: ErrorBody | null): SendwiaError {
  const e = json?.error
  const provider = Number(e?.provider_code)
  return new SendwiaError(
    status,
    e?.code ?? `http_${status}`,
    e?.message ?? (status === 401 ? 'API key SendWia ditolak' : `SendWia membalas ${status}`),
    e?.retriable ?? (status >= 500 || status === 429),
    typeof e?.retry_after === 'number' ? e.retry_after : null,
    e?.request_id ?? null,
    e?.provider_code != null && Number.isFinite(provider) ? provider : undefined,
  )
}

/** Lists come as `data: [...]` or `data: { object: "list", data: [...] }`, depending on the endpoint. */
function listOf<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[]
  const inner = (data as { data?: unknown } | null | undefined)?.data
  return Array.isArray(inner) ? (inner as T[]) : []
}

export function createSendwiaApi({
  apiKey,
  baseUrl = process.env.SENDWIA_BASE_URL || DEFAULT_BASE_URL,
  fetch: fetchImpl = globalThis.fetch,
}: {
  apiKey: string
  baseUrl?: string
  fetch?: typeof fetch
}) {
  /** SendWia's clock minus ours, from its last answer: this computer's clock can be wrong. */
  let clockOffset = 0

  async function once(method: string, path: string, { query, body, form, idempotencyKey }: RequestOptions) {
    const url = new URL(`/api/v2${path}`, baseUrl)
    for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) url.searchParams.set(key, String(value))
    const res = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const serverTime = Date.parse(res.headers.get('date') ?? '')
    if (!Number.isNaN(serverTime)) clockOffset = serverTime - Date.now()
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!res.ok) throw toError(res.status, json as ErrorBody | null)
    return json ?? {}
  }

  async function request(method: string, path: string, options: RequestOptions = {}): Promise<Record<string, unknown>> {
    try {
      return await once(method, path, options)
    } catch (err) {
      // One quick retry when the answer got lost. Sends carry an Idempotency-Key, so nobody is messaged twice.
      const ambiguous = !(err instanceof SendwiaError) || AMBIGUOUS_STATUSES.has(err.status)
      if (!ambiguous || !(method === 'GET' || options.idempotencyKey)) throw err
      try {
        return await once(method, path, options)
      } catch (second) {
        if (second instanceof SendwiaError) second.maybeDelivered = true
        throw second
      }
    }
  }

  const page = <T>(json: Record<string, unknown>): Page<T> => ({
    items: listOf<T>(json.data),
    nextCursor: json.has_more === false ? null : ((json.next_cursor as string | null | undefined) ?? null),
  })

  return {
    /** What SendWia's clock says at our time `now`. */
    serverTime: (now: Date): number => now.getTime() + clockOffset,

    /** Checks the key without sending anything. */
    async me(): Promise<SendwiaContext> {
      const data = (await request('GET', '/me')).data as Partial<SendwiaContext> | undefined
      return { account: { name: data?.account?.name ?? null }, livemode: data?.livemode !== false, balance: data?.balance ?? null }
    },

    async accounts(): Promise<SendwiaAccount[]> {
      return listOf<SendwiaAccount>((await request('GET', '/accounts')).data)
    },

    /** Official templates Meta has approved, for one of our numbers. */
    async approvedTemplates(from: string): Promise<SendwiaTemplate[]> {
      const json = await request('GET', '/templates', { query: { gateway: 'official', status: 'approved', from } })
      return listOf<SendwiaTemplate>(json.data).filter((t) => t.gateway === 'official' && t.status === 'APPROVED')
    },

    /** Sends one message; returns the WhatsApp message id its later status updates refer to. */
    async send(message: Record<string, unknown>, idempotencyKey: string = randomUUID()): Promise<{ messageId: string }> {
      const data = (await request('POST', '/messages', { body: message, idempotencyKey })).data as
        | { id?: string; message_id?: string | null; status?: string }
        | undefined
      if (data?.status === 'failed') throw new SendwiaError(422, 'send_failed', 'SendWia gagal mengirim pesan ini')
      return { messageId: data?.message_id || data?.id || `sendwia-${idempotencyKey}` }
    },

    /** Uploads a file and returns the public URL WhatsApp can fetch it from. */
    async uploadMedia(file: Blob, filename: string): Promise<string> {
      const form = new FormData()
      form.append('file', file, filename)
      const data = (await request('POST', '/media', { form })).data as { url?: string } | undefined
      if (!data?.url) throw new Error('SendWia tidak mengembalikan alamat foto')
      return data.url
    },

    async inbound(cursor?: string): Promise<Page<SendwiaInbound>> {
      return page(await request('GET', '/messages/inbound', { query: { limit: 100, cursor } }))
    },

    /** Messages sent through the API since `createdAfter`, with their latest status. */
    async sentMessages(createdAfter: Date, cursor?: string): Promise<Page<SendwiaOutbound>> {
      return page(await request('GET', '/messages', { query: { source: 'api', created_after: createdAfter.toISOString(), limit: 100, cursor } }))
    },

    /** What people wrote to leads outside this app since `createdAfter`: from the phone or the SendWia dashboard. */
    async ownMessages(createdAfter: Date, cursor?: string): Promise<Page<SendwiaOwnMessage>> {
      return page(
        await request('GET', '/messages', {
          query: { source: 'chat', sender: 'agent,phone', created_after: createdAfter.toISOString(), limit: 100, cursor },
        }),
      )
    },

    /** The subscription as SendWia has it now; null when it no longer exists. */
    async webhook(id: string): Promise<SendwiaWebhook | null> {
      try {
        return (await request('GET', `/webhooks/${encodeURIComponent(id)}`)).data as SendwiaWebhook
      } catch (err) {
        if (err instanceof SendwiaError && err.status === 404) return null
        throw err
      }
    },

    /** Turns a paused or disabled subscription back on. */
    async activateWebhook(id: string): Promise<void> {
      await request('PATCH', `/webhooks/${encodeURIComponent(id)}`, { body: { status: 'active' } })
    },

    async createWebhook(url: string, events: string[]): Promise<SendwiaWebhook> {
      return (await request('POST', '/webhooks', { body: { url, events, include_groups: false, description: 'Bot Pencari Buyer' } }))
        .data as SendwiaWebhook
    },

    async deleteWebhook(id: string): Promise<void> {
      await request('DELETE', `/webhooks/${encodeURIComponent(id)}`)
    },
  }
}
