import { createHmac, timingSafeEqual } from 'node:crypto'

export type WaEvent =
  /** `accountId`: which linked number received it (absent for the Cloud API). */
  | { kind: 'message'; from: string; waMessageId: string; body: string; timestamp: number; accountId?: number }
  /** Sent by the owner from the linked phone (not by this app). */
  | { kind: 'own_message'; to: string; waMessageId: string; body: string; timestamp: number; accountId?: number }
  | {
      kind: 'status'
      waMessageId: string
      status: 'sent' | 'delivered' | 'read' | 'failed'
      errorCode?: number
    }

type InboundMessage = {
  from: string
  id: string
  timestamp: string
  type: string
  text?: { body: string }
  button?: { text: string }
  interactive?: { button_reply?: { title: string }; list_reply?: { title: string } }
}

type InboundStatus = { id: string; status: string; errors?: { code: number }[] }

type Payload = {
  entry?: { changes?: { value?: { messages?: InboundMessage[]; statuses?: InboundStatus[] } }[] }[]
}

const STATUSES = new Set(['sent', 'delivered', 'read', 'failed'])

export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith('sha256=')) return false
  const given = Buffer.from(header.slice('sha256='.length), 'hex')
  const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest()
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export function verifyChallenge(params: URLSearchParams, verifyToken: string): string | null {
  if (params.get('hub.mode') !== 'subscribe') return null
  if (params.get('hub.verify_token') !== verifyToken) return null
  return params.get('hub.challenge')
}

function messageBody(m: InboundMessage): string {
  return (
    m.text?.body ??
    m.button?.text ??
    m.interactive?.button_reply?.title ??
    m.interactive?.list_reply?.title ??
    `[${m.type}]`
  )
}

export function parseWebhook(payload: unknown): WaEvent[] {
  const events: WaEvent[] = []
  for (const entry of (payload as Payload | null)?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const m of change.value?.messages ?? []) {
        events.push({
          kind: 'message',
          from: m.from,
          waMessageId: m.id,
          body: messageBody(m),
          timestamp: Number(m.timestamp) * 1000,
        })
      }
      for (const s of change.value?.statuses ?? []) {
        if (!STATUSES.has(s.status)) continue
        const errorCode = s.errors?.[0]?.code
        events.push({
          kind: 'status',
          waMessageId: s.id,
          status: s.status as 'sent' | 'delivered' | 'read' | 'failed',
          ...(errorCode !== undefined ? { errorCode } : {}),
        })
      }
    }
  }
  return events
}