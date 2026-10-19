import { z } from 'zod'

export const AI_INTENTS = [
  'interested',
  'not_interested',
  'question',
  'opt_out',
  'needs_human',
] as const

export type AiIntent = (typeof AI_INTENTS)[number]

export type AiDecision = {
  reply: string
  intent: AiIntent
}

export const decisionSchema = z.object({
  reply: z.string(),
  intent: z.enum(AI_INTENTS),
})

export interface AiResponder {
  respond(context: {
    leadName: string
    productInfo: string
    instructions?: string
    messages: Array<{ role: 'user' | 'assistant'; content: string }>
  }): Promise<AiDecision>
  /** First message to a lead that has never been contacted (linked WhatsApp, no template). */
  writeOpener?(context: OpenerContext): Promise<string>
}

export type OpenerContext = {
  leadName: string
  category: string | null
  city: string | null
  country: string
  kind: 'business' | 'investor'
  productInfo: string
  instructions?: string
}

/** Owner's direction, appended to every prompt; facts still come only from the company info. */
function instructionsBlock(instructions: string | undefined): string {
  const text = instructions?.trim()
  if (!text) return ''
  return `

The business owner gave these instructions. Follow them for the goal of the conversation, tone and what to say or avoid, but never invent facts that are not in the company information:
<owner_instructions>
${text}
</owner_instructions>`
}

const OPT_OUT_FOOTER = {
  id: 'Balas STOP jika tidak ingin dihubungi lagi.',
  en: "Reply STOP if you'd rather not hear from us.",
}

function openerPrompts(ctx: OpenerContext): { system: string; user: string } {
  const indonesian = ctx.country === 'ID'
  const system = `You write the first WhatsApp message from the company described in <company_info> to a business that has never been contacted before.

Rules:
- 2 to 4 short sentences, plain text, no markdown, at most one emoji.
- Greet the business by its name and make clear why you are reaching out to them specifically.
- Use only facts from <company_info>. Never invent prices, discounts, certifications or delivery terms.
- End with one simple question that is easy to answer.
- Do not add an unsubscribe line; it is appended automatically.
- Output only the message text.

<company_info>
${ctx.productInfo || 'A company looking for new business partners.'}
</company_info>${instructionsBlock(ctx.instructions)}`
  const target =
    ctx.kind === 'investor'
      ? 'This is an investor. Introduce the company briefly and ask whether they would be open to hearing about the investment opportunity.'
      : 'This is a potential customer or partner. Introduce what the company offers that is relevant to them.'
  const user = [
    `Business name: ${ctx.leadName}`,
    ctx.category ? `Category: ${ctx.category}` : null,
    ctx.city ? `City: ${ctx.city}` : null,
    target,
    `Write the message in ${indonesian ? 'Bahasa Indonesia' : 'English'}.`,
  ]
    .filter(Boolean)
    .join('\n')
  return { system, user }
}

export function parseDecision(text: string): AiDecision {
  // Find the first JSON object in text
  const match = text.match(/\{[\s\S]*?\}/)
  if (!match) {
    throw new Error('No JSON object found in response')
  }
  const parsed = JSON.parse(match[0])
  return decisionSchema.parse(parsed)
}

type CompletionChunk = { choices?: { message?: { content?: string }; delta?: { content?: string } }[] }

/**
 * 9Router combos can answer as server-sent events even when stream=false,
 * so accept both a plain completion and an SSE stream of deltas.
 */
async function readCompletionText(res: Response): Promise<string> {
  const raw = await res.text()
  if (!raw.trimStart().startsWith('data:')) {
    const data = JSON.parse(raw) as CompletionChunk
    return data.choices?.[0]?.message?.content ?? ''
  }
  let text = ''
  for (const line of raw.split('\n')) {
    const payload = line.startsWith('data:') ? line.slice(5).trim() : ''
    if (!payload || payload === '[DONE]') continue
    const chunk = JSON.parse(payload) as CompletionChunk
    const choice = chunk.choices?.[0]
    text += choice?.delta?.content ?? choice?.message?.content ?? ''
  }
  return text
}

type RouterOptions = {
  baseUrl: string
  apiKey?: string
  model: string
  fetch?: typeof fetch
}

export function createRouterResponder({
  baseUrl,
  apiKey,
  model,
  fetch: fetchImpl = globalThis.fetch,
}: RouterOptions): AiResponder {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`

  async function complete(messages: Array<{ role: string; content: string }>): Promise<string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-9Router-Token-Saver': 'off',
    }
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, stream: false, messages }),
    })
    if (!res.ok) {
      throw new Error(`9Router error ${res.status}: ${await res.text()}`)
    }
    return readCompletionText(res)
  }

  return {
    async writeOpener(ctx) {
      const { system, user } = openerPrompts(ctx)
      const text = (await complete([
        { role: 'system', content: system },
        { role: 'user', content: user },
      ]))
        .trim()
        .replace(/^["“]|["”]$/g, '')
        .trim()
      if (!text) throw new Error('AI returned an empty opener')
      return `${text}\n\n${ctx.country === 'ID' ? OPT_OUT_FOOTER.id : OPT_OUT_FOOTER.en}`
    },

    async respond({ leadName, productInfo, instructions, messages }): Promise<AiDecision> {
      const systemPrompt = `You are an AI sales assistant responding to a prospect on WhatsApp.
Prospect Business Name: ${leadName}

Our Product / Offer Info:
${productInfo || 'We offer high quality products and direct B2B supply.'}

Instructions:
1. Reply naturally and concisely in the same language the prospect uses (usually English or Indonesian). Keep answers brief and suitable for WhatsApp.
2. Determine the prospect's intent:
   - "interested": Prospect shows interest, requests quote, asks for catalog or next steps.
   - "not_interested": Prospect politely declines or says they do not need the service/product.
   - "question": Prospect asks a specific question about product specs, shipping, origin, pricing, etc.
   - "opt_out": Prospect asks to be unsubscribed or to stop messaging.
   - "needs_human": Complex negotiation, angry customer, request to speak with a human manager, or edge case.
3. You MUST respond with ONLY a valid JSON object in this exact schema, without additional commentary:
{"reply": "<your response message>", "intent": "<interested | not_interested | question | opt_out | needs_human>"}${instructionsBlock(instructions)}`

      return parseDecision(await complete([{ role: 'system', content: systemPrompt }, ...messages]))
    },
  }
}