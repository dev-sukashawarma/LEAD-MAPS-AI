import type { WaEvent } from '@/lib/whatsapp/webhook'

/** The subset of a Baileys WAMessage this app reads (kept local so the web build never imports Baileys). */
export type InboundMessage = {
  key: {
    remoteJid?: string | null
    remoteJidAlt?: string | null
    participant?: string | null
    fromMe?: boolean | null
    id?: string | null
  }
  message?: Record<string, unknown> | null
  messageTimestamp?: number | string | { toNumber(): number } | null
}

const PHONE_JID = /^(\d+)(?::\d+)?@s\.whatsapp\.net$/

/** Phone number (digits only) of the chat partner; null when only a privacy LID is known. */
export function phoneFromKey(key: InboundMessage['key']): string | null {
  for (const jid of [key.remoteJid, key.remoteJidAlt]) {
    const match = jid?.match(PHONE_JID)
    if (match) return match[1]
  }
  return null
}

type AnyMessage = Record<string, { text?: string; caption?: string; selectedDisplayText?: string; title?: string } | string | undefined>

export function messageText(message: Record<string, unknown> | null | undefined): string | null {
  if (!message) return null
  const m = message as AnyMessage
  const text =
    (typeof m.conversation === 'string' ? m.conversation : undefined) ??
    (m.extendedTextMessage as { text?: string } | undefined)?.text ??
    (m.imageMessage as { caption?: string } | undefined)?.caption ??
    (m.videoMessage as { caption?: string } | undefined)?.caption ??
    (m.documentMessage as { caption?: string } | undefined)?.caption ??
    (m.buttonsResponseMessage as { selectedDisplayText?: string } | undefined)?.selectedDisplayText ??
    (m.templateButtonReplyMessage as { selectedDisplayText?: string } | undefined)?.selectedDisplayText ??
    (m.listResponseMessage as { title?: string } | undefined)?.title
  if (text) return text
  const type = Object.keys(message).find((k) => k !== 'messageContextInfo')
  return type ? `[${type}]` : null
}

function toMillis(ts: InboundMessage['messageTimestamp']): number {
  if (ts == null) return Date.now()
  if (typeof ts === 'object') return ts.toNumber() * 1000
  return Number(ts) * 1000
}

/** Turns Baileys upserts into the same events the Cloud API webhook produces. */
export function toInboundEvents(messages: InboundMessage[]): WaEvent[] {
  const events: WaEvent[] = []
  for (const m of messages) {
    const jid = m.key.remoteJid ?? ''
    if (m.key.fromMe || !m.key.id) continue
    if (jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) continue
    const from = phoneFromKey(m.key)
    const body = messageText(m.message)
    if (!from || !body) continue
    events.push({ kind: 'message', from, waMessageId: m.key.id, body, timestamp: toMillis(m.messageTimestamp) })
  }
  return events
}
