/** Mailbox used for Email AI: SMTP to send, IMAP to read replies. Set in the environment. */
export type MailServer = { host: string; port: number; secure: boolean; user: string; pass: string }

export type EmailConfig = {
  smtp: MailServer
  imap: MailServer
  /** Sender address and display name, e.g. "Maulana <maulana@pantaureview.com>". */
  from: string
  fromName: string | null
}

function port(value: string | undefined, fallback: number): number {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

/**
 * Reads SMTP_* and IMAP_* variables; null until the mailbox is set up. IMAP falls back to the
 * SMTP login, since most providers use one account for both.
 */
export function emailConfigFromEnv(env: Record<string, string | undefined> = process.env): EmailConfig | null {
  const smtpHost = env.SMTP_HOST?.trim()
  const user = env.SMTP_USER?.trim()
  const pass = env.SMTP_PASSWORD
  const imapHost = env.IMAP_HOST?.trim()
  if (!smtpHost || !user || !pass || !imapHost) return null

  const smtpPort = port(env.SMTP_PORT, 465)
  const imapPort = port(env.IMAP_PORT, 993)
  return {
    smtp: { host: smtpHost, port: smtpPort, secure: smtpPort === 465, user, pass },
    imap: {
      host: imapHost,
      port: imapPort,
      secure: imapPort === 993,
      user: env.IMAP_USER?.trim() || user,
      pass: env.IMAP_PASSWORD || pass,
    },
    from: env.EMAIL_FROM?.trim() || user,
    fromName: env.EMAIL_FROM_NAME?.trim() || null,
  }
}
