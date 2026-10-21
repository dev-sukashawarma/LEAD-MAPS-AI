import { getAuthConfig } from '@/lib/auth/session'
import type { Db } from '@/lib/db/client'
import { getSettings, type StoredEmailAccount } from '@/lib/settings/repo'
import { googleOAuthApp } from './google'
import { decryptSecret } from './secret'

/** Mailbox used for Email AI: SMTP to send, IMAP to read replies. */
export type MailServer = { host: string; port: number; secure: boolean; user: string; pass: string }

export type EmailConfig = {
  smtp: MailServer
  imap: MailServer
  /** Google accounts sign in with OAuth (XOAUTH2) instead of the password in smtp/imap. */
  oauth?: { clientId: string; clientSecret: string; refreshToken: string } | null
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

/** A mailbox connected from the Email AI page, with its password decrypted. */
export function emailConfigFromAccount(account: StoredEmailAccount, secret: string): EmailConfig {
  if (account.authType === 'google') {
    const app = googleOAuthApp()
    if (!app || !account.refreshTokenEnc) throw new Error('Login Google belum dikonfigurasi di server')
    const server = (host: string, port: number): MailServer => ({ host, port, secure: true, user: account.user, pass: '' })
    return {
      smtp: server(account.smtpHost, account.smtpPort),
      imap: server(account.imapHost, account.imapPort),
      oauth: { clientId: app.clientId, clientSecret: app.clientSecret, refreshToken: decryptSecret(account.refreshTokenEnc, secret) },
      from: account.address,
      fromName: account.fromName,
    }
  }
  const pass = decryptSecret(account.passwordEnc, secret)
  return {
    smtp: { host: account.smtpHost, port: account.smtpPort, secure: account.smtpPort === 465, user: account.user, pass },
    imap: { host: account.imapHost, port: account.imapPort, secure: account.imapPort === 993, user: account.user, pass },
    from: account.address,
    fromName: account.fromName,
  }
}

/** The account connected in the app wins; SMTP_/IMAP_ variables remain a fallback. */
export function resolveEmailConfig(db: Db, env: Record<string, string | undefined> = process.env): EmailConfig | null {
  const account = getSettings(db).emailAccount
  const secret = getAuthConfig()?.secret
  if (account && secret) {
    try {
      return emailConfigFromAccount(account, secret)
    } catch (err) {
      console.error('Saved email account cannot be read:', err)
    }
  }
  return emailConfigFromEnv(env)
}

/** Changes whenever the mailbox or its login changes, to rebuild clients only then. */
export function emailConfigKey(config: EmailConfig | null): string {
  if (!config) return ''
  const { smtp, imap } = config
  return [config.from, config.fromName, smtp.host, smtp.port, smtp.user, smtp.pass, imap.host, imap.port, imap.user, imap.pass, config.oauth?.refreshToken ?? ''].join('|')
}
