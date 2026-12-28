export const OPT_OUT_CONFIRMATION =
  'You have been unsubscribed and will not receive further messages.'

const OPT_OUT_CONFIRMATION_ID = 'Baik, kami tidak akan menghubungi nomor ini lagi. Mohon maaf atas gangguannya.'

/** Confirmation for a keyword opt-out, in Indonesian for Indonesian leads and English otherwise. */
export function optOutConfirmation(country: string): string {
  return country === 'ID' ? OPT_OUT_CONFIRMATION_ID : OPT_OUT_CONFIRMATION
}

const EXACT_KEYWORDS = new Set([
  'stop',
  'unsubscribe',
  'berhenti',
  'cancel',
  'quit',
  'end',
  'optout',
  'opt-out',
])

const PHRASES = [
  'stop messaging',
  'stop contact',
  'stop wa',
  'jangan kirim',
  'jangan hubungi',
  'jangan chat',
  'jangan wa ',
  'jangan ganggu',
  'tidak usah kirim',
  'tolong hapus',
  'hapus nomor',
  'remove my number',
  'do not message',
  'do not contact',
]

export function isOptOut(text: string): boolean {
  // "Stop." and "STOP!!" mean the same as "stop".
  const normalized = text.trim().toLowerCase().replace(/[\s.,!?]+$/, '')
  if (!normalized) return false

  // Check exact words or single-word matches
  const tokens = normalized.split(/\s+/)
  if (tokens.length === 1 && EXACT_KEYWORDS.has(tokens[0])) return true

  // Check if string contains explicit stop phrases
  for (const phrase of PHRASES) {
    if (normalized.includes(phrase)) return true
  }

  // Check if message is essentially just a short opt-out like "please stop"
  if (/^(please\s+|tolong\s+)?(stop|unsubscribe|cancel|berhenti)(\s+(please|ya|aja|saja|dong|kak|pak|bu|min|mas|mbak))*$/i.test(normalized)) {
    return true
  }

  return false
}