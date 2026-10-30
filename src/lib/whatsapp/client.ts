export class WaApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | undefined,
    message: string,
  ) {
    super(`WhatsApp API ${status}${code ? ` (${code})` : ''}: ${message}`)
    this.name = 'WaApiError'
  }
}

export interface WhatsAppClient {
  sendTemplate(
    to: string,
    template: { name: string; lang: string; params: string[] },
  ): Promise<{ messageId: string }>
  /** `from` picks which linked number sends it; empty means the first connected number. */
  sendText(to: string, body: string, from?: number | null): Promise<{ messageId: string }>
  /** Sends an image (promo/product photo) to the recipient. */
  sendImage?(to: string, image: Buffer | string, caption?: string, from?: number | null): Promise<{ messageId: string }>
  /** Shows "typing..." to the lead while a reply is being written (linked WhatsApp only). */
  sendTyping?(to: string, from?: number | null): Promise<void>
}

type Options = {
  phoneNumberId: string
  accessToken: string
  graphVersion?: string
  fetch?: typeof fetch
}

type GraphResponse = {
  messages?: { id: string }[]
  error?: { code?: number; message?: string }
}

const digits = (e164: string) => e164.replace(/\D/g, '')

export function createWhatsAppClient({
  phoneNumberId,
  accessToken,
  graphVersion = 'v23.0',
  fetch: fetchImpl = globalThis.fetch,
}: Options): WhatsAppClient {
  const url = `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`

  async function send(payload: Record<string, unknown>): Promise<{ messageId: string }> {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...payload }),
    })
    const data = (await res.json().catch(() => ({}))) as GraphResponse
    if (!res.ok) {
      throw new WaApiError(res.status, data.error?.code, data.error?.message ?? res.statusText)
    }
    const messageId = data.messages?.[0]?.id
    if (!messageId) throw new WaApiError(res.status, undefined, 'Response has no message id')
    return { messageId }
  }

  return {
    sendTemplate: (to, t) =>
      send({
        to: digits(to),
        type: 'template',
        template: {
          name: t.name,
          language: { code: t.lang },
          components:
            t.params.length > 0
              ? [{ type: 'body', parameters: t.params.map((text) => ({ type: 'text', text })) }]
              : [],
        },
      }),
    sendText: (to, body) =>
      send({ to: digits(to), type: 'text', text: { body, preview_url: false } }),
    sendImage: (to, image, caption) => {
      const link = typeof image === 'string' ? image : ''
      return send({
        to: digits(to),
        type: 'image',
        image: { link, ...(caption ? { caption } : {}) },
      })
    },
  }
}
