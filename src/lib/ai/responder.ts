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
    messages: Array<{ role: 'user' | 'assistant'; content: string }>
  }): Promise<AiDecision>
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

  return {
    async respond({ leadName, productInfo, messages }): Promise<AiDecision> {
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
{"reply": "<your response message>", "intent": "<interested | not_interested | question | opt_out | needs_human>"}`

      const payload = {
        model,
        stream: false,
        messages: [
          { role: 'system', content: systemPrompt },
          ...messages,
        ],
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-9Router-Token-Saver': 'off',
      }
      if (apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`
      }

      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      })

      if (!res.ok) {
        throw new Error(`9Router error ${res.status}: ${await res.text()}`)
      }

      return parseDecision(await readCompletionText(res))
    },
  }
}