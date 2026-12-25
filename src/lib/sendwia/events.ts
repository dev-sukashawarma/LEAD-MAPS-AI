import { createHmac, timingSafeEqual } from 'node:crypto'
import type { WaEvent } from '@/lib/whatsapp/events'
import type { SendwiaInbound, SendwiaOutbound, SendwiaOwnMessage } from './api'

/** Events this app subscribes to. Replies of SendWia's own bot are left out: this app is the bot. */
export const WEBHOOK_EVENTS = [
  'message.received',
  'message.status',
  'message.failed',
  'message.sent_from_phone',
  'message.sent_by_agent',
  'contact.opted_out',
]

/**
 * Checks `X-SendWia-Signature: t=<unix>,v1=<hex>`, an HMAC-SHA256 of "<t>.<raw body>". While a secret is
 * being rotated there can be several v1 values. The age of `t` is not checked on purpose: SendWia replays
 * old deliveries after an outage, and handling an event twice changes nothing.
 */
export function verifySendwiaSignature(rawBody: string, header: string | null, secret: string): boolean {
  const parts = (header ?? '').split(',').map((p) => p.trim())
  const t = parts.find((p) => p.startsWith('t='))?.slice(2)
  if (!t) return false
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`, 'utf8').digest()
  return parts
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const given = Buffer.from(p.slice(3), 'hex')
      return given.length === expected.length && timingSafeEqual(given, expected)
    })
}

const MEDIA_LABELS: Record<string, string> = {
  image: 'Foto',
  video: 'Video',
  audio: 'Pesan suara',
  voice: 'Pesan suara',
  document: 'Dokumen',
  sticker: 'Stiker',
  location: 'Lokasi',
  contacts: 'Kontak',
}

/** Not something the lead wrote. */
const IGNORED_TYPES = new Set(['reaction', 'system', 'unsupported'])

/** "[Foto] caption" and the like, so a photo or voice note reads clearly in the chat and to the AI. */
function bodyOf(m: { type?: string; text?: string | null; location?: SendwiaInbound['location'] }): string | null {
  const type = m.type ?? 'text'
  if (IGNORED_TYPES.has(type)) return null
  const text = m.text?.trim() || [m.location?.name, m.location?.address].filter(Boolean).join(', ')
  const label = MEDIA_LABELS[type]
  if (label) return text ? `[${label}] ${text}` : `[${label}]`
  return text || (type === 'text' ? null : `[${type}]`)
}

const millis = (iso: string | null | undefined, fallback: number) => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isNaN(t) ? fallback : t
}

/** Our number for a SendWia account id; undefined when it is not one of the official numbers in use. */
export type AccountLookup = (providerId: string) => number | undefined

export function inboundEvent(m: SendwiaInbound, accounts: AccountLookup, now: Date = new Date()): WaEvent | null {
  if (!m.from || !m.message_id || m.group_id || m.chat_type === 'group') return null
  const accountId = accounts(m.account_id)
  const body = bodyOf(m)
  if (accountId === undefined || !body) return null
  return {
    kind: 'message',
    from: m.from,
    waMessageId: m.message_id,
    body,
    timestamp: millis(m.received_at, now.getTime()),
    accountId,
    mediaUrl: m.type === 'image' && m.media_url?.startsWith('https://') ? m.media_url : null,
  }
}

const STATUSES = ['sent', 'delivered', 'read', 'failed'] as const

export function statusEvent(m: SendwiaOutbound): WaEvent | null {
  const status = STATUSES.find((s) => s === m.status)
  if (!status || !m.message_id) return null
  if (status !== 'failed') return { kind: 'status', waMessageId: m.message_id, status }
  const error = m.error as { message?: string; provider_code?: number | string } | string | null | undefined
  const message = typeof error === 'string' ? error : error?.message
  const code = typeof error === 'object' && error?.provider_code != null ? Number(error.provider_code) : NaN
  return {
    kind: 'status',
    waMessageId: m.message_id,
    status,
    error: message || 'Pesan gagal terkirim',
    ...(Number.isFinite(code) ? { errorCode: code } : {}),
  }
}

export function ownMessageEvent(m: SendwiaOwnMessage, accounts: AccountLookup, now: Date = new Date()): WaEvent | null {
  // The docs do not list account_id for messages typed on the phone: without it the lead's own chat decides.
  const accountId = m.account_id ? accounts(m.account_id) : undefined
  const id = m.message_id || m.id
  const body = bodyOf(m)
  if ((m.account_id && accountId === undefined) || !m.to || !id || !body) return null
  return { kind: 'own_message', to: m.to, waMessageId: id, body, timestamp: millis(m.sent_at, now.getTime()), accountId }
}

/** Turns one webhook delivery ({ id, type, created_at, data }) into an event; null when there is nothing to do. */
export function parseSendwiaWebhook(payload: unknown, accounts: AccountLookup, now: Date = new Date()): WaEvent | null {
  const event = payload as { type?: string; data?: Record<string, unknown> } | null
  const data = event?.data
  if (!data || typeof data !== 'object') return null
  switch (event?.type) {
    case 'message.received':
      return inboundEvent(data as unknown as SendwiaInbound, accounts, now)
    case 'message.status':
    case 'message.failed':
      return statusEvent({ status: event.type === 'message.failed' ? 'failed' : '', ...data } as SendwiaOutbound)
    case 'message.sent_from_phone':
    case 'message.sent_by_agent':
      return ownMessageEvent(data as SendwiaOwnMessage, accounts, now)
    case 'contact.opted_out':
      return typeof data.phone === 'string' && data.phone ? { kind: 'opt_out', phone: data.phone } : null
    default:
      return null
  }
}
