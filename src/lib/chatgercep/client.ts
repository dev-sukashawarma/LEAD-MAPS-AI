/**
 * ChatGercep (https://chatgercep.com) answers the leads this app opened, from the same WhatsApp number but over
 * its linked device, so those answers are not paid messages. One route: GET /api/konteks-chat tells whether the
 * number is ready, POST tells it which opener a lead got and pauses it in a chat.
 */
export const DEFAULT_CHATGERCEP_URL = 'https://chatgercep.com'
/** Short: the worker waits for this between two leads. */
const TIMEOUT_MS = 5_000
const MAX_REASON = 300

/** One key per ChatGercep number; the number follows from the key. */
export const CHATGERCEP_KEY = /^cgk_[A-Za-z0-9]{8}_[A-Za-z0-9]{32}$/

/** ChatGercep's own codes, and two of ours: nobody answered, or something else did. */
const CODES = ['kunci_tidak_sah', 'isian_tidak_sah', 'terlalu_besar', 'terlalu_sering', 'nomor_tidak_siap', 'galat_server'] as const
export type ChatgercepCode = (typeof CODES)[number] | 'tidak_terjangkau' | 'jawaban_tidak_dikenal'

/** A failed ChatGercep request. Branch on `code`; the message is Indonesian and may be shown. */
export class ChatgercepError extends Error {
  constructor(
    readonly code: ChatgercepCode,
    message: string,
    /** HTTP status, or 0 when there was no answer. */
    readonly status = 0,
  ) {
    super(message)
    this.name = 'ChatgercepError'
  }

  /** This request itself is wrong; repeating it, or sending it later, changes nothing. */
  get rejected(): boolean {
    return this.code === 'isian_tidak_sah' || this.code === 'terlalu_besar'
  }
}

export type ChatgercepStatus = { wa: string; label: string; ready: boolean; reason: string | null }

/** An opening template, as ChatGercep needs it to understand a bare "boleh". */
export type OpenerContext = {
  id: string
  /** Digits only. */
  telepon: string
  teks: string
  usaha: string
  kota?: string
  kategori?: string
  isian: string[]
  arahan?: string
}

export type ChatgercepApi = ReturnType<typeof createChatgercepApi>

/** The address to talk to, or null when it is not https (http only on this computer). */
export function chatgercepUrl(raw: string): string | null {
  const text = raw.trim()
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.username || url.password) return null
    return url.protocol === 'https:' || (url.protocol === 'http:' && local) ? url.origin : null
  } catch {
    return null
  }
}

type Answer = {
  ok?: unknown
  siap?: unknown
  alasan?: unknown
  nomor?: { wa?: unknown; label?: unknown } | null
  galat?: { kode?: unknown; pesan?: unknown } | null
}

function toError(status: number, json: Answer | null): ChatgercepError {
  const code = CODES.find((c) => c === json?.galat?.kode)
  const text = typeof json?.galat?.pesan === 'string' ? json.galat.pesan.trim().slice(0, MAX_REASON) : ''
  if (code) return new ChatgercepError(code, text || `ChatGercep membalas ${status}`, status)
  if (status === 401) return new ChatgercepError('kunci_tidak_sah', text || 'Kunci ChatGercep ditolak', status)
  if (status >= 500) return new ChatgercepError('galat_server', `ChatGercep sedang bermasalah (${status})`, status)
  return new ChatgercepError('jawaban_tidak_dikenal', `Alamat ini tidak menjawab seperti ChatGercep (${status})`, status)
}

export function createChatgercepApi({ url, key, fetch: fetchImpl = globalThis.fetch }: { url: string; key: string; fetch?: typeof fetch }) {
  async function request(body?: Record<string, unknown>): Promise<Answer> {
    let res: Response
    let json: Answer | null
    try {
      res = await fetchImpl(new URL('/api/konteks-chat', url), {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        // The key must not travel on to another address.
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const text = await res.text()
      try {
        json = JSON.parse(text) as Answer | null
      } catch {
        json = null
      }
    } catch (err) {
      console.error('ChatGercep request failed:', err)
      throw new ChatgercepError('tidak_terjangkau', 'ChatGercep tidak bisa dihubungi')
    }
    // A login page or proxy can answer 200 too; only ChatGercep says ok.
    if (!res.ok || json?.ok !== true) throw toError(res.status, json)
    return json
  }

  const send = async (aksi: string, fields: Record<string, unknown>): Promise<void> => {
    await request({ aksi, ...fields })
  }

  return {
    /** Checks the key without changing anything. */
    async status(): Promise<ChatgercepStatus> {
      const { nomor, siap, alasan } = await request()
      return {
        wa: typeof nomor?.wa === 'string' ? nomor.wa.replace(/\D/g, '') : '',
        label: typeof nomor?.label === 'string' ? nomor.label.trim().slice(0, 80) : '',
        ready: siap === true,
        reason: typeof alasan === 'string' ? alasan.trim().slice(0, MAX_REASON) || null : null,
      }
    },
    /** Announces an opener before it is sent. Repeating it with the same id changes nothing. */
    register: (opener: OpenerContext) => send('daftar', { ...opener, sumber: 'leads' }),
    /** The opener was accepted for delivery. */
    confirm: (id: string, sentAt: Date, messageId?: string | null) =>
      send('terkirim', { id, pada: Math.floor(sentAt.getTime() / 1000), ...(messageId ? { pesan_id: messageId } : {}) }),
    /** The opener never reached the lead. */
    cancel: (id: string) => send('batal', { id }),
    /** Keeps ChatGercep's AI out of one person's chat. */
    pause: (phone: string, minutes: number) => send('jeda', { telepon: phone, menit: minutes }),
    resume: (phone: string) => send('lanjut', { telepon: phone }),
  }
}
