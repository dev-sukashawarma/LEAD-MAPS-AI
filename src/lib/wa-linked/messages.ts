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

const WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'documentWithCaptionMessage', 'editedMessage']

type ButtonsMessage = {
  contentText?: string
  text?: string
  footerText?: string
  buttons?: { buttonText?: { displayText?: string } }[]
}
type InteractiveMessage = {
  header?: { title?: string }
  body?: { text?: string }
  footer?: { text?: string }
  nativeFlowMessage?: { buttons?: { buttonParamsJson?: string }[] }
}
type TemplateMessage = { hydratedTemplate?: { hydratedTitleText?: string; hydratedContentText?: string; hydratedFooterText?: string } }
type ListMessage = { title?: string; description?: string; buttonText?: string }

/** Text of the menus and button messages WhatsApp Business accounts send, with their options. */
function businessMessageText(message: Record<string, unknown>): string | undefined {
  const join = (parts: (string | undefined)[], options: string[] = []) => {
    const lines = parts.filter((p): p is string => Boolean(p?.trim()))
    if (options.length) lines.push(options.map((o) => `[${o}]`).join(' '))
    return lines.length ? lines.join('\n\n') : undefined
  }
  const buttons = message.buttonsMessage as ButtonsMessage | undefined
  if (buttons) {
    const options = (buttons.buttons ?? []).map((b) => b.buttonText?.displayText).filter((t): t is string => Boolean(t))
    return join([buttons.contentText ?? buttons.text, buttons.footerText], options)
  }
  const interactive = message.interactiveMessage as InteractiveMessage | undefined
  if (interactive) {
    const options = (interactive.nativeFlowMessage?.buttons ?? [])
      .map((b) => {
        try {
          return (JSON.parse(b.buttonParamsJson ?? '{}') as { display_text?: string }).display_text
        } catch {
          return undefined
        }
      })
      .filter((t): t is string => Boolean(t))
    return join([interactive.header?.title, interactive.body?.text, interactive.footer?.text], options)
  }
  const template = (message.templateMessage as TemplateMessage | undefined)?.hydratedTemplate
  if (template) return join([template.hydratedTitleText, template.hydratedContentText, template.hydratedFooterText])
  const list = message.listMessage as ListMessage | undefined
  if (list) return join([list.title, list.description], list.buttonText ? [list.buttonText] : [])
  return undefined
}

const MEDIA_LABELS: Record<string, string> = {
  imageMessage: 'Foto',
  videoMessage: 'Video',
  audioMessage: 'Pesan suara',
  documentMessage: 'Dokumen',
  documentWithCaptionMessage: 'Dokumen',
  stickerMessage: 'Stiker',
  locationMessage: 'Lokasi',
  contactMessage: 'Kontak',
}

/** "[Foto] caption" and the like, so a photo or voice note reads clearly in the chat and to the AI. */
function mediaText(message: Record<string, unknown>): string | undefined {
  for (const [type, label] of Object.entries(MEDIA_LABELS)) {
    const media = message[type] as { caption?: string; fileName?: string; message?: { documentMessage?: { caption?: string; fileName?: string } } } | undefined
    if (!media) continue
    const inner = media.message?.documentMessage
    const caption = (media.caption ?? inner?.caption ?? '').trim()
    const fileName = (media.fileName ?? inner?.fileName ?? '').trim()
    const detail = caption || (label === 'Dokumen' ? fileName : '')
    return detail ? `[${label}] ${detail}` : `[${label}]`
  }
  return undefined
}

/**
 * WhatsApp bookkeeping that is not something the lead wrote: disappearing-message settings,
 * deletions, edits of keys, reactions, encryption setup and the like.
 */
const SYSTEM_TYPES = new Set([
  'messageContextInfo',
  'protocolMessage',
  'senderKeyDistributionMessage',
  'reactionMessage',
  'encReactionMessage',
  'pollUpdateMessage',
  'keepInChatMessage',
  'pinInChatMessage',
  'deviceSentMessage',
  'callLogMesssage',
  'call',
])

export function messageText(message: Record<string, unknown> | null | undefined): string | null {
  if (!message) return null
  if (Object.keys(message).every((type) => SYSTEM_TYPES.has(type))) return null
  const m = message as AnyMessage
  const media = mediaText(message)
  if (media) return media
  const text =
    (typeof m.conversation === 'string' ? m.conversation : undefined) ??
    (m.extendedTextMessage as { text?: string } | undefined)?.text ??
    (m.buttonsResponseMessage as { selectedDisplayText?: string } | undefined)?.selectedDisplayText ??
    (m.templateButtonReplyMessage as { selectedDisplayText?: string } | undefined)?.selectedDisplayText ??
    (m.listResponseMessage as { title?: string } | undefined)?.title ??
    businessMessageText(message)
  if (text) return text
  // Wrappers such as ephemeral or view-once messages hold the real message inside.
  for (const wrapper of WRAPPERS) {
    const inner = (message[wrapper] as { message?: Record<string, unknown> } | undefined)?.message
    if (inner) return messageText(inner)
  }
  const type = Object.keys(message).find((k) => k !== 'messageContextInfo')
  return type ? `[${type}]` : null
}

/** True for a photo message, also inside an ephemeral or view-once wrapper. */
export function hasImage(message: Record<string, unknown> | null | undefined): boolean {
  if (!message) return false
  if (message.imageMessage) return true
  return WRAPPERS.some((wrapper) => hasImage((message[wrapper] as { message?: Record<string, unknown> } | undefined)?.message))
}

function toMillis(ts: InboundMessage['messageTimestamp']): number {
  if (ts == null) return Date.now()
  if (typeof ts === 'object') return ts.toNumber() * 1000
  return Number(ts) * 1000
}

const isOneToOne = (jid: string) => !(jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter'))

/** Turns Baileys upserts into the same events the Cloud API webhook produces. */
export function toInboundEvents(messages: InboundMessage[]): WaEvent[] {
  const events: WaEvent[] = []
  for (const m of messages) {
    const jid = m.key.remoteJid ?? ''
    if (m.key.fromMe || !m.key.id) continue
    if (!isOneToOne(jid)) continue
    const from = phoneFromKey(m.key)
    const body = messageText(m.message)
    if (!from || !body) continue
    events.push({ kind: 'message', from, waMessageId: m.key.id, body, timestamp: toMillis(m.messageTimestamp) })
  }
  return events
}

/** Messages the owner sent from the linked phone itself (fromMe), to show them in the chat. */
export function toOwnMessageEvents(messages: InboundMessage[]): WaEvent[] {
  const events: WaEvent[] = []
  for (const m of messages) {
    const jid = m.key.remoteJid ?? ''
    if (!m.key.fromMe || !m.key.id || !isOneToOne(jid)) continue
    const to = phoneFromKey(m.key)
    const body = messageText(m.message)
    if (!to || !body) continue
    events.push({ kind: 'own_message', to, waMessageId: m.key.id, body, timestamp: toMillis(m.messageTimestamp) })
  }
  return events
}
