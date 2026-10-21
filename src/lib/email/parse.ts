import { simpleParser, type AddressObject, type HeaderValue } from 'mailparser'

export type IncomingEmail = {
  messageId: string | null
  inReplyTo: string | null
  references: string[]
  /** Sender address, lower case. */
  from: string | null
  subject: string
  /** The new text only: quoted history and signatures' reply chains are cut off. */
  text: string
  date: Date | null
  /** Out-of-office and other autoresponder mail: stored, never answered by the AI. */
  autoReply: boolean
  /** Delivery failure report, with the addresses that bounced. */
  bounce: boolean
  bouncedRecipients: string[]
}

const QUOTE_HEADERS = [
  /^On .+wrote:\s*$/i,
  /^Pada .+menulis:\s*$/i,
  /^Le .+a écrit\s*:\s*$/i,
  /^-{2,}\s*Original Message\s*-{2,}/i,
  /^-{2,}\s*Pesan Asli\s*-{2,}/i,
  /^From:\s.+/i,
  /^Dari:\s.+/i,
  /^_{10,}$/,
]

/** Drops the quoted previous messages a reply carries below the new text. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const kept: string[] = []
  for (const [i, line] of lines.entries()) {
    const trimmed = line.trim()
    // Gmail wraps a long "Pada …, Nama <email>\nmenulis:" line, so also try it joined with the next.
    const joined = `${trimmed} ${lines[i + 1]?.trim() ?? ''}`
    if (QUOTE_HEADERS.some((re) => re.test(trimmed) || re.test(joined))) break
    if (trimmed.startsWith('>')) continue
    kept.push(line)
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

const AUTO_SUBJECT = /^(auto(matic)?[ -]?reply|out of (the )?office|balasan otomatis|autoreply|automatische antwort|réponse automatique)/i

function headerText(value: HeaderValue | undefined): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.join(', ')
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object' && 'value' in value) return String((value as { value: unknown }).value)
  return String(value)
}

/** RFC 3834 and the common vendor headers that mark autoresponder mail. */
export function looksAutomatic(headers: Map<string, HeaderValue>, subject: string): boolean {
  const auto = headerText(headers.get('auto-submitted')).toLowerCase()
  if (auto && auto !== 'no') return true
  if (headers.has('x-autoreply') || headers.has('x-autorespond') || headers.has('x-autoresponse')) return true
  const precedence = headerText(headers.get('precedence')).toLowerCase()
  if (['bulk', 'junk', 'auto_reply', 'list'].includes(precedence)) return true
  return AUTO_SUBJECT.test(subject.trim())
}

function firstAddress(value: AddressObject | AddressObject[] | undefined): string | null {
  const list = Array.isArray(value) ? value : value ? [value] : []
  for (const group of list) {
    for (const entry of group.value) if (entry.address) return entry.address.toLowerCase()
  }
  return null
}

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi

export async function parseIncoming(raw: Buffer | string): Promise<IncomingEmail> {
  const mail = await simpleParser(raw)
  const from = firstAddress(mail.from)
  const subject = mail.subject ?? ''
  const contentType = headerText(mail.headers.get('content-type')).toLowerCase()
  const bounce =
    contentType.includes('report-type=delivery-status') ||
    /^(mailer-daemon|postmaster)@/.test(from ?? '') ||
    /^(undeliverable|delivery status notification|mail delivery failed|returned mail)/i.test(subject)
  const references = Array.isArray(mail.references) ? mail.references : mail.references ? [mail.references] : []
  const fullText = mail.text ?? ''

  return {
    messageId: mail.messageId ?? null,
    inReplyTo: mail.inReplyTo ?? null,
    references,
    from,
    subject,
    text: bounce ? fullText.trim() : stripQuoted(fullText),
    date: mail.date ?? null,
    autoReply: !bounce && looksAutomatic(mail.headers, subject),
    bounce,
    bouncedRecipients: bounce ? [...new Set((fullText.match(EMAIL_PATTERN) ?? []).map((a) => a.toLowerCase()))] : [],
  }
}
