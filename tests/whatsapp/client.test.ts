import { describe, expect, it } from 'vitest'
import { createWhatsAppClient, WaApiError } from '@/lib/whatsapp/client'

function fakeFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(JSON.stringify(body), { status })
  }) as unknown as typeof fetch
  return { fn, calls }
}

const ok = { messages: [{ id: 'wamid.1' }] }

describe('createWhatsAppClient', () => {
  it('sends a template with body parameters', async () => {
    const f = fakeFetch(200, ok)
    const wa = createWhatsAppClient({ phoneNumberId: 'PNID', accessToken: 'TOKEN', fetch: f.fn })
    const res = await wa.sendTemplate('+971501234567', { name: 'intro', lang: 'en_US', params: ['Acme', 'Dubai'] })
    expect(res).toEqual({ messageId: 'wamid.1' })
    expect(f.calls[0].url).toBe('https://graph.facebook.com/v23.0/PNID/messages')
    expect((f.calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer TOKEN')
    expect(JSON.parse(f.calls[0].init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '971501234567',
      type: 'template',
      template: {
        name: 'intro',
        language: { code: 'en_US' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Acme' },
              { type: 'text', text: 'Dubai' },
            ],
          },
        ],
      },
    })
  })

  it('omits components for templates without parameters and honors graphVersion', async () => {
    const f = fakeFetch(200, ok)
    const wa = createWhatsAppClient({ phoneNumberId: 'PNID', accessToken: 'T', graphVersion: 'v99.0', fetch: f.fn })
    await wa.sendTemplate('+15551230000', { name: 'hello_world', lang: 'en_US', params: [] })
    expect(f.calls[0].url).toBe('https://graph.facebook.com/v99.0/PNID/messages')
    expect(JSON.parse(f.calls[0].init.body as string).template.components).toEqual([])
  })

  it('sends free text', async () => {
    const f = fakeFetch(200, ok)
    const wa = createWhatsAppClient({ phoneNumberId: 'PNID', accessToken: 'T', fetch: f.fn })
    await wa.sendText('+971501234567', 'Hello!')
    expect(JSON.parse(f.calls[0].init.body as string)).toMatchObject({
      to: '971501234567',
      type: 'text',
      text: { body: 'Hello!', preview_url: false },
    })
  })

  it('throws WaApiError with the Graph error code', async () => {
    const f = fakeFetch(400, { error: { code: 131026, message: 'Message undeliverable' } })
    const wa = createWhatsAppClient({ phoneNumberId: 'PNID', accessToken: 'T', fetch: f.fn })
    const err = await wa.sendText('+971501234567', 'x').catch((e) => e)
    expect(err).toBeInstanceOf(WaApiError)
    expect(err).toMatchObject({ status: 400, code: 131026 })
    expect(err.message).toContain('Message undeliverable')
  })
})