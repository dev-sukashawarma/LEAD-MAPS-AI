import { describe, expect, it } from 'vitest'
import { createRouterResponder, parseDecision, providerRequest, replySystemPrompt, timeOfDayInJakarta } from '@/lib/ai/responder'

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

describe('writeOpener', () => {
  function capture(content: string) {
    const bodies: Array<Record<string, unknown>> = []
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string))
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })
    }) as unknown as typeof fetch
    return { bodies, ai: createRouterResponder({ baseUrl: 'http://router/v1', model: 'combo', fetch: fakeFetch }) }
  }

  it('asks for a personal first message without an opt-out line', async () => {
    const { bodies, ai } = capture('"Hello Al-Sultan Charcoal, we export coconut charcoal from Indonesia. Would you like our price list?"')
    const text = await ai.writeOpener!({
      leadName: 'Al-Sultan Charcoal',
      category: 'Pemasok',
      city: 'Dubai',
      country: 'AE',
      kind: 'business',
      productInfo: 'We export coconut charcoal from Indonesia.',
    })
    expect(text).toBe(
      'Hello Al-Sultan Charcoal, we export coconut charcoal from Indonesia. Would you like our price list?',
    )
    const messages = bodies[0].messages as Array<{ role: string; content: string }>
    expect(bodies[0]).toMatchObject({ model: 'combo', stream: false })
    expect(messages[0].content).toContain('We export coconut charcoal from Indonesia.')
    expect(messages[1].content).toContain('Al-Sultan Charcoal')
    expect(messages[1].content).toContain('English')
  })

  it('writes in Indonesian for Indonesian leads and frames investors as an investment intro', async () => {
    const { bodies, ai } = capture('Halo KINA, kami dari PT Contoh.')
    const text = await ai.writeOpener!({ leadName: 'KINA', category: null, city: 'Jakarta', country: 'ID', kind: 'investor', productInfo: 'x' })
    expect(text).toBe('Halo KINA, kami dari PT Contoh.')
    const user = (bodies[0].messages as Array<{ content: string }>)[1].content
    expect(user).toContain('Bahasa Indonesia')
    expect(user).toContain('investor')
  })

  it('rejects an empty answer', async () => {
    const { ai } = capture('   ')
    await expect(ai.writeOpener!({ leadName: 'A', category: null, city: null, country: 'AE', kind: 'business', productInfo: 'x' })).rejects.toThrow()
  })
})

describe('owner instructions', () => {
  function capture(content: string) {
    const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = []
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string))
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })
    }) as unknown as typeof fetch
    return { bodies, ai: createRouterResponder({ baseUrl: 'http://router/v1', model: 'combo', fetch: fakeFetch }) }
  }

  it('adds the instructions to the opener and reply prompts', async () => {
    const opener = capture('Hello!')
    await opener.ai.writeOpener!({ leadName: 'A', category: null, city: null, country: 'AE', kind: 'business', productInfo: 'x', instructions: 'Goal: book a call. Never mention prices.' })
    expect(opener.bodies[0].messages[0].content).toContain('<owner_brief>\nx\n\nGoal: book a call. Never mention prices.\n</owner_brief>')

    const reply = capture('{"reply":"Sure","intent":"question"}')
    await reply.ai.respond({ leadName: 'A', productInfo: 'x', instructions: 'Answer in one sentence.', messages: [{ role: 'user', content: 'hi' }] })
    expect(reply.bodies[0].messages[0].content).toContain('Answer in one sentence.')
  })

  it('uses whatever the brief has, and says so when it is empty', async () => {
    const opener = capture('Hello!')
    await opener.ai.writeOpener!({ leadName: 'A', category: null, city: null, country: 'AE', kind: 'business', productInfo: 'x', instructions: '  ' })
    expect(opener.bodies[0].messages[0].content).toContain('<owner_brief>\nx\n</owner_brief>')
    const empty = capture('Hello!')
    await empty.ai.writeOpener!({ leadName: 'A', category: null, city: null, country: 'AE', kind: 'business', instructions: '' })
    expect(empty.bodies[0].messages[0].content).toContain('No brief was given')
  })
})

describe('describeLead', () => {
  it('asks for a short Indonesian note from the given facts only', async () => {
    const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = []
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string))
      return new Response(JSON.stringify({ choices: [{ message: { content: '  "Kumo Shabu adalah restoran Jepang di Jakarta."  ' } }] }), { status: 200 })
    }) as unknown as typeof fetch
    const ai = createRouterResponder({ baseUrl: 'http://router/v1', model: 'combo', fetch: fakeFetch })
    const text = await ai.describeLead!({
      name: 'Kumo Shabu', kind: 'business', category: 'Restoran Jepang', city: 'Jakarta', country: 'ID',
      address: 'One Belpark Mall', website: null, rating: 4.6, ratingCount: 1234, googleSummary: null, siteDescription: null,
    })
    expect(text).toBe('Kumo Shabu adalah restoran Jepang di Jakarta.')
    expect(bodies[0].messages[0].content).toContain('Bahasa Indonesia')
    expect(bodies[0].messages[1].content).toContain('Rating: 4.6 (1234 ulasan)')
    expect(bodies[0].messages[1].content).not.toContain('Website:')
    // Address and location are shown in other profile rows, so the AI never sees them.
    expect(bodies[0].messages[1].content).not.toContain('One Belpark Mall')
    expect(bodies[0].messages[1].content).not.toContain('Jakarta')
    expect(bodies[0].messages[0].content).toContain('never mention a street')
  })
})

describe('readImage', () => {
  it('sends the photo as an image and asks for exact transfer details', async () => {
    const bodies: Array<{ messages: Array<{ role: string; content: unknown }> }> = []
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string))
      return new Response(JSON.stringify({ choices: [{ message: { content: ' Bukti transfer: berhasil, Rp44.000 ' } }] }), { status: 200 })
    }) as unknown as typeof fetch
    const ai = createRouterResponder({ baseUrl: 'http://router/v1', model: 'combo', fetch: fakeFetch })
    expect(await ai.readImage!({ data: Buffer.from('abc'), mimeType: 'image/jpeg' })).toBe('Bukti transfer: berhasil, Rp44.000')
    expect(bodies[0].messages[0].content).toContain('Bukti transfer:')
    expect(bodies[0].messages[1].content).toContainEqual({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,YWJj' } })
  })
})

describe('reply prompt', () => {
  it('checks transfer proofs and never confirms a payment itself', () => {
    const prompt = replySystemPrompt('Kumo Shabu', undefined, undefined, 'Saya Yusril, jual wig.')
    expect(prompt).toContain('the amount must equal the agreed total exactly')
    expect(prompt).toContain('Never say a payment is received or confirmed')
    expect(prompt).toMatch(/today is \S+, \d+ \S+ \d{4}/)
    expect(prompt).not.toContain('HAND-OVER')
    expect(replySystemPrompt('Kumo Shabu', undefined, undefined, 'x', 'whatsapp', true)).toContain('HAND-OVER')
  })

  it('mirrors the prospect, follows the sales flow to a close and knows the prospect', async () => {
    const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = []
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string))
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"reply":"Siap Kak","intent":"question"}' } }] }), { status: 200 })
    }) as unknown as typeof fetch
    const ai = createRouterResponder({ baseUrl: 'http://router/v1', model: 'combo', fetch: fakeFetch })
    await ai.respond({
      leadName: 'Kumo Shabu',
      lead: { category: 'Restoran Jepang', city: 'Jakarta', rating: 4.6, ratingCount: 330, about: 'Restoran shabu-shabu.' },
      instructions: 'Saya Maulana dari PantauReview.',
      messages: [{ role: 'user', content: 'boleh kak, gmn caranya?' }],
    })
    const system = bodies[0].messages[0].content
    expect(system).toContain('Category: Restoran Jepang')
    expect(system).toContain('Google rating: 4.6 from 330 reviews')
    expect(system).toContain('About: Restoran shabu-shabu.')
    expect(system).toContain('MATCH THEIR STYLE')
    expect(system).toContain('Close: ask for one small, concrete yes')
    expect(system).toContain('Saya Maulana dari PantauReview.')
  })
})

describe('human tone', () => {
  it('asks the opener for plain WhatsApp paragraphs, greeting from the sender, with an Indonesian tone example', async () => {
    const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = []
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string))
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Halo Kak' } }] }), { status: 200 })
    }) as unknown as typeof fetch
    const ai = createRouterResponder({ baseUrl: 'http://router/v1', model: 'combo', fetch: fakeFetch })
    await ai.writeOpener!({ leadName: 'Bubur Kwang Tung', category: 'Restoran', city: 'Jakarta', country: 'ID', kind: 'business', instructions: 'Saya Maulana dari PantauReview.' })
    await ai.writeOpener!({ leadName: 'Acme', category: null, city: null, country: 'AE', kind: 'business', instructions: 'x' })
    const [id, en] = bodies.map((b) => b.messages[0].content)
    expect(id).toContain('The greeting is never "from" the business you are writing to.')
    expect(id).toContain('blank line between them')
    expect(id).toContain('Good examples')
    expect(en).not.toContain('Good examples')
  })

  it('includes human texting style, photo instructions, and automated greeting rules in replySystemPrompt', () => {
    const promptWithPhotos = replySystemPrompt('Laskar UI', undefined, 'Promo shawarma', undefined, 'whatsapp', false, true)
    expect(promptWithPhotos).toContain('TEXT LIKE A REAL PERSON ON WHATSAPP')
    expect(promptWithPhotos).toContain('Mirror their length')
    expect(promptWithPhotos).toContain('Each paragraph is sent as its own chat bubble')
    expect(promptWithPhotos).toContain('Semoga membantu')
    expect(promptWithPhotos).toMatch(/now \d{2}\.\d{2} WIB \((pagi|siang|sore|malam)\)/)
    expect(promptWithPhotos).not.toContain('WhatsApp Formatting (crucial for mobile readability)')
    expect(promptWithPhotos).toContain('Product/promo photos ARE available for this chat')
    expect(promptWithPhotos).toContain('Ada yg mau ditanyakan?')
    expect(promptWithPhotos).toContain('"sendPhotos": <true | false>')

    const promptNoPhotos = replySystemPrompt('Laskar UI', undefined, 'Promo shawarma', undefined, 'whatsapp', false, false)
    expect(promptNoPhotos).toContain('No photos are attached to this chat')
  })

  it('parses decision with sendPhotos field', () => {
    const raw = '{"reply":"Berikut fotonya ya Kak!","intent":"interested","sendPhotos":true}'
    expect(parseDecision(raw)).toEqual({
      reply: 'Berikut fotonya ya Kak!',
      intent: 'interested',
      sendPhotos: true,
    })
  })
})

describe('providerRequest', () => {
  it('only sends the 9Router header to custom gateways', () => {
    expect(providerRequest('custom', 'k').headers['X-9Router-Token-Saver']).toBe('off')
    expect(providerRequest('openai', 'k').headers['X-9Router-Token-Saver']).toBeUndefined()
    expect(providerRequest('openai', 'k').headers['Authorization']).toBe('Bearer k')
  })

  it('gives Claude a token limit and its own key header', () => {
    const { headers, extraBody } = providerRequest('anthropic', 'sk-ant')
    expect(headers['x-api-key']).toBe('sk-ant')
    expect(extraBody.max_tokens).toBe(2048)
  })
})

describe('timeOfDayInJakarta', () => {
  it('names the part of the day in Jakarta time', () => {
    expect(timeOfDayInJakarta(new Date('2026-11-23T01:30:00Z'))).toBe('08.30 WIB (pagi)')
    expect(timeOfDayInJakarta(new Date('2026-11-23T13:00:00Z'))).toBe('20.00 WIB (malam)')
  })
})
