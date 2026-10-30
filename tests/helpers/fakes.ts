import type { WhatsAppClient } from '@/lib/whatsapp/client'

export type WaCall = {
  kind: 'template' | 'text' | 'image'
  to: string
  name?: string
  lang?: string
  params?: string[]
  body?: string
  image?: Buffer | string
  caption?: string
}

export function fakeWa(fail?: (call: WaCall) => Error | undefined) {
  const calls: WaCall[] = []
  const record = async (call: WaCall) => {
    calls.push(call)
    const err = fail?.(call)
    if (err) throw err
    return { messageId: `wamid.out${calls.length}` }
  }
  const client: WhatsAppClient = {
    sendTemplate: (to, t) => record({ kind: 'template', to, name: t.name, lang: t.lang, params: t.params }),
    sendText: (to, body) => record({ kind: 'text', to, body }),
    sendImage: (to, image, caption) => record({ kind: 'image', to, image, caption }),
  }
  return { client, calls }
}