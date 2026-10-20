import { z } from 'zod'

export const AI_INTENTS = [
  'interested',
  'not_interested',
  'question',
  'opt_out',
  'needs_human',
  'auto_reply',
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
    productInfo?: string
    instructions?: string
    messages: Array<{ role: 'user' | 'assistant'; content: string }>
  }): Promise<AiDecision>
  /** First message to a lead that has never been contacted (linked WhatsApp, no template). */
  writeOpener?(context: OpenerContext): Promise<string>
  /** Short "Tentang" note about a lead for the Inbox, from known facts only. */
  describeLead?(facts: LeadFacts): Promise<string>
}

export type LeadFacts = {
  name: string
  kind: 'business' | 'investor'
  category: string | null
  city: string | null
  country: string
  address: string | null
  website: string | null
  rating: number | null
  ratingCount: number | null
  googleSummary: string | null
  siteDescription: string | null
}

const DESCRIBE_SYSTEM = `You write a short "About" note in Bahasa Indonesia about a business or investor, for a salesperson deciding how to approach them.

Rules:
- 2 to 3 short sentences, plain text, no markdown, no lists.
- Say what they sell or do: their products, specialty, style or focus. Read this from the descriptions, and also from the name and category: a name that names a product or service tells you what they sell (e.g. "Rumah kita frozen bento", Toko → a shop selling frozen bento, i.e. ready-to-heat Japanese-style lunch boxes; "Kopi Kenangan" → a coffee shop).
- Briefly explain what that product or service is, so the salesperson understands the business. Add what is notable (for example a high rating with many reviews).
- The salesperson already sees the address, city, phone, website and email elsewhere, so never mention a street, mall, floor, district, city, website or contact details.
- Use only the facts given and what the name and category plainly say. Never invent prices, menus, history, size, owners, investments or opinions.
- State it plainly, without hedging words ("kemungkinan", "dilihat dari namanya"), and do not remark on missing information.
- If the name says nothing about the products, describe the category in one or two sentences (what such a business typically offers), without claiming specifics.
- Output only the note.`

function describeLeadPrompt(f: LeadFacts): string {
  return [
    `Name: ${f.name}`,
    `Type: ${f.kind === 'investor' ? 'investor' : 'business'}`,
    f.category ? `Category: ${f.category}` : null,
    f.rating != null ? `Rating: ${f.rating} (${f.ratingCount ?? 0} ulasan)` : null,
    f.googleSummary ? `Google description: ${f.googleSummary}` : null,
    f.siteDescription ? `Website description: ${f.siteDescription}` : null,
  ]
    .filter(Boolean)
    .join('\n')
}

export type OpenerContext = {
  leadName: string
  category: string | null
  city: string | null
  country: string
  kind: 'business' | 'investor'
  productInfo?: string
  instructions?: string
}

/**
 * The owner's brief is the AI's only source of facts about the sender: who they are,
 * what they offer, the goal of the chat and the tone. (productInfo is the older
 * separate field, still honoured when present.)
 */
function ownerBrief(productInfo: string | undefined, instructions: string | undefined): string {
  const text = [productInfo?.trim(), instructions?.trim()].filter(Boolean).join('\n\n')
  return `<owner_brief>\n${text || 'No brief was given. Do not claim anything about the sender.'}\n</owner_brief>`
}

const OPT_OUT_FOOTER = {
  id: 'Balas STOP jika tidak ingin dihubungi lagi.',
  en: "Reply STOP if you'd rather not hear from us.",
}

function openerPrompts(ctx: OpenerContext): { system: string; user: string } {
  const indonesian = ctx.country === 'ID'
  const system = `You write the first WhatsApp message from a business owner to a business they have never contacted.
Everything you know about the sender (who they are, what they offer, what they want from this chat and the tone to use) is in <owner_brief>.

Rules:
- 2 to 4 short sentences, plain text, no markdown, at most one emoji.
- Greet the business by its name and make clear why you are reaching out to them specifically.
- Use only facts from <owner_brief>. Never invent a company name, prices, discounts, certifications or delivery terms; if the brief does not name the sender, do not name one.
- Follow the goal and tone given in <owner_brief>.
- End with one simple question that is easy to answer.
- Do not add an unsubscribe line; it is appended automatically.
- Output only the message text.

${ownerBrief(ctx.productInfo, ctx.instructions)}`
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
    async describeLead(facts) {
      const text = (await complete([
        { role: 'system', content: DESCRIBE_SYSTEM },
        { role: 'user', content: describeLeadPrompt(facts) },
      ]))
        .trim()
        .replace(/^["“]|["”]$/g, '')
        .trim()
      if (!text) throw new Error('AI returned an empty description')
      return text
    },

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

What you know about us, the sender (who we are, what we offer, the goal and tone to follow):
${ownerBrief(productInfo, instructions)}

Instructions:
1. Reply naturally and concisely in the same language the prospect uses (usually English or Indonesian). Keep answers brief and suitable for WhatsApp. Answer all of the prospect's latest messages together in one reply.
   If the prospect's latest message is an automated message (a WhatsApp Business greeting or away message, "pesan otomatis", "terima kasih telah menghubungi", a numbered menu, a price or product list sent to everyone, "kami akan segera membalas"), use intent "auto_reply" with an empty "reply" so nothing is sent and we wait for the person. Use only facts from <owner_brief>; never invent prices, stock or terms. If the answer is not in the brief, use intent "needs_human".
2. Determine the prospect's intent:
   - "interested": Prospect shows interest, requests quote, asks for catalog or next steps.
   - "not_interested": Prospect politely declines or says they do not need the service/product.
   - "question": Prospect asks a specific question about product specs, shipping, origin, pricing, etc.
   - "opt_out": Prospect asks to be unsubscribed or to stop messaging.
   - "needs_human": Complex negotiation, angry customer, request to speak with a human manager, or edge case.
   - "auto_reply": The message was sent automatically by their WhatsApp Business account, not typed by a person.
3. You MUST respond with ONLY a valid JSON object in this exact schema, without additional commentary:
{"reply": "<your response message>", "intent": "<interested | not_interested | question | opt_out | needs_human | auto_reply>"}`

      return parseDecision(await complete([{ role: 'system', content: systemPrompt }, ...messages]))
    },
  }
}