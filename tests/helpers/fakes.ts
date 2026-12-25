import type { SendOptions, WhatsAppClient } from '@/lib/whatsapp/client'

export type WaCall = {
  kind: 'template' | 'text' | 'image'
  to: string
  /** Template id and the values of its variables. */
  id?: number
  params?: string[]
  body?: string
  image?: string
  caption?: string
  /** Number of ours that was asked to send; left out when the caller named none. */
  from?: number
  idempotencyKey?: string
}

export function fakeWa(fail?: (call: WaCall) => Error | undefined) {
  const calls: WaCall[] = []
  const record = async (call: WaCall, from?: number | null, options?: SendOptions) => {
    calls.push({ ...call, ...(from != null ? { from } : {}), ...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}) })
    const err = fail?.(calls.at(-1)!)
    if (err) throw err
    return { messageId: `wamid.out${calls.length}` }
  }
  const client: WhatsAppClient = {
    sendTemplate: (to, t, from, options) => record({ kind: 'template', to, id: t.id, params: t.params }, from, options),
    sendText: (to, body, from, options) => record({ kind: 'text', to, body }, from, options),
    sendImage: (to, image, caption, from, options) => record({ kind: 'image', to, image, caption }, from, options),
  }
  return { client, calls }
}
