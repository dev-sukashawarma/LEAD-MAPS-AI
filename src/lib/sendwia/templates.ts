import type { SendwiaApi, SendwiaTemplate } from './api'

/** What a batch remembers of its template, so the chat shows the text the lead really got. */
export type CampaignTemplate = {
  id: number
  name: string
  language: string
  body: string
  /** Variable names in the order Meta numbers them: {{1}}, {{2}}, ... */
  keys: string[]
}

/** A template as the "Mulai chat AI" panel shows it. */
export type TemplateView = CampaignTemplate & {
  category: string | null
  examples: (string | null)[]
  header: { format: string; text: string | null; mediaUrl: string | null } | null
  footer: string | null
  buttons: string[]
  /** Why this app cannot send it; null when it can. */
  unsupported: string | null
}

const PLACEHOLDER = /\{\{\s*([^{}\s]+)\s*\}\}/g
const hasPlaceholder = (text: string | null | undefined) => /\{\{[^{}]+\}\}/.test(text ?? '')

function unsupportedReason(t: SendwiaTemplate, keys: string[]): string | null {
  if (t.category === 'AUTHENTICATION') return 'Template kode OTP tidak dipakai untuk menyapa lead.'
  if (t.cards?.length) return 'Template carousel belum didukung.'
  if (hasPlaceholder(t.header?.text)) return 'Judul template memakai variabel; hanya variabel di isi pesan yang didukung.'
  if (t.header?.media_required) return 'Header media template ini belum punya berkas bawaan. Pasang dulu di SendWia.'
  if (t.buttons?.some((b) => b.type === 'COPY_CODE' || hasPlaceholder(b.url))) return 'Tombol template memakai variabel; belum didukung.'
  const inBody = new Set([...(t.body ?? '').matchAll(PLACEHOLDER)].map((m) => m[1]))
  if (inBody.size !== keys.length || keys.some((k) => !inBody.has(k))) return 'Variabel template tidak cocok dengan isi pesannya.'
  return null
}

export function templateView(t: SendwiaTemplate): TemplateView {
  const variables = [...(t.variables ?? [])].sort((a, b) => a.position - b.position)
  const keys = variables.map((v) => v.key)
  return {
    id: t.id,
    name: t.name,
    language: t.language ?? 'id',
    body: t.body ?? '',
    keys,
    category: t.category,
    examples: variables.map((v) => v.example),
    header: t.header ? { format: t.header.format, text: t.header.text ?? null, mediaUrl: t.header.media_url ?? null } : null,
    footer: t.footer ?? null,
    buttons: (t.buttons ?? []).map((b) => b.text ?? '').filter(Boolean),
    unsupported: unsupportedReason(t, keys),
  }
}

/** Approved templates every given number can send (numbers on different WABAs do not share templates). */
export async function templatesForSenders(api: SendwiaApi, providerIds: string[]): Promise<TemplateView[]> {
  const lists = await Promise.all(providerIds.map((id) => api.approvedTemplates(id)))
  const [first = [], ...rest] = lists
  return first.filter((t) => rest.every((list) => list.some((o) => o.id === t.id))).map(templateView)
}

/** The template text with its variables filled in. */
export function renderTemplate(template: Pick<CampaignTemplate, 'body' | 'keys'>, params: string[]): string {
  return template.body.replace(PLACEHOLDER, (whole, key: string) => {
    const i = template.keys.indexOf(key)
    return i === -1 ? whole : (params[i] ?? whole)
  })
}
