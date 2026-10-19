import { describe, expect, it } from 'vitest'
import { createRouterResponder, parseDecision } from '@/lib/ai/responder'

describe('parseDecision', () => {
  it('extracts and validates pure JSON', () => {
    const raw = '{"reply":"Hello! Yes, we have charcoal in stock.","intent":"question"}'
    expect(parseDecision(raw)).toEqual({
      reply: 'Hello! Yes, we have charcoal in stock.',
      intent: 'question',
    })
  })

  it('extracts JSON surrounded by markdown or explanatory text', () => {
    const raw = `Here is my reply:
\`\`\`json
{
  "reply": "Thank you for letting us know.",
  "intent": "not_interested"
}
\`\`\``
    expect(parseDecision(raw)).toEqual({
      reply: 'Thank you for letting us know.',
      intent: 'not_interested',
    })
  })

  it('throws on missing or invalid fields', () => {
    expect(() => parseDecision('no json here')).toThrow()
    expect(() => parseDecision('{"reply": "hi", "intent": "unknown"}')).toThrow()
  })
})

describe('createRouterResponder', () => {
  it('calls 9Router OpenAI-compatible endpoint with headers and extracts decision', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '{"reply":"Certainly! Our charcoal is 100% natural coconut.","intent":"interested"}',
              },
            },
          ],
        }),
        { status: 200 },
      )
    }) as unknown as typeof fetch

    const responder = createRouterResponder({
      baseUrl: 'http://localhost:20128/v1',
      apiKey: 'test-key',
      model: 'cc/claude-opus-4-6',
      fetch: fakeFetch,
    })

    const decision = await responder.respond({
      leadName: 'Acme Traders',
      productInfo: 'We supply premium coconut shell charcoal briquettes from Indonesia.',
      messages: [{ role: 'user', content: 'What kind of charcoal do you sell?' }],
    })

    expect(decision).toEqual({
      reply: 'Certainly! Our charcoal is 100% natural coconut.',
      intent: 'interested',
    })

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('http://localhost:20128/v1/chat/completions')
    const headers = calls[0].init.headers as Record<string, string>
    expect(headers['Authorization']).toBe('Bearer test-key')
    expect(headers['X-9Router-Token-Saver']).toBe('off')

    const body = JSON.parse(calls[0].init.body as string)
    expect(body.model).toBe('cc/claude-opus-4-6')
    expect(body.messages[0].role).toBe('system')
    expect(body.messages[0].content).toContain('Acme Traders')
    expect(body.messages[0].content).toContain('premium coconut shell charcoal')
  })
})
describe('createRouterResponder with 9Router streaming', () => {
  const sse = (chunks: string[]) =>
    chunks.map((c) => `data: ${JSON.stringify({ id: 'x', choices: [{ index: 0, delta: { content: c } }] })}\n\n`).join('') +
    'data: [DONE]\n\n'

  it('asks for a non-streaming completion', async () => {
    let body: Record<string, unknown> = {}
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(init.body as string)
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"reply":"Hi","intent":"question"}' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
    const ai = createRouterResponder({ baseUrl: 'http://router/v1', model: 'combo', fetch: fakeFetch })
    await ai.respond({ leadName: 'Acme', productInfo: 'x', messages: [{ role: 'user', content: 'hi' }] })
    expect(body.stream).toBe(false)
  })

  it('reads a server-sent-events answer when the router streams anyway', async () => {
    const fakeFetch = (async () =>
      new Response(sse(['{"reply":"Our MOQ is ', 'one container.","intent":', '"question"}']), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })) as unknown as typeof fetch
    const ai = createRouterResponder({ baseUrl: 'http://router/v1', model: 'combo', fetch: fakeFetch })
    await expect(
      ai.respond({ leadName: 'Acme', productInfo: 'x', messages: [{ role: 'user', content: 'MOQ?' }] }),
    ).resolves.toEqual({ reply: 'Our MOQ is one container.', intent: 'question' })
  })
})
