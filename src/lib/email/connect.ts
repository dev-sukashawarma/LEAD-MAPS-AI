import { ImapFlow } from 'imapflow'
import nodemailer from 'nodemailer'
import type { Db } from '@/lib/db/client'
import { updateSettings, type StoredEmailAccount } from '@/lib/settings/repo'
import type { MailServer } from './config'
import { guessServers, type HostPort, type MxLookup } from './detect'
import type { GoogleGrant } from './google'
import { encryptSecret } from './secret'

export type ConnectInput = {
  address: string
  password: string
  fromName?: string | null
  /** Optional manual servers; detected from the address when left out. */
  smtpHost?: string | null
  smtpPort?: number | null
  imapHost?: string | null
  imapPort?: number | null
}

export type Verifier = {
  smtp(server: MailServer): Promise<void>
  imap(server: MailServer): Promise<void>
}

const TIMEOUT_MS = 15_000

function withTimeout<T>(work: Promise<T>, what: string): Promise<T> {
  return Promise.race([
    work,
    new Promise<T>((_, reject) => setTimeout(() => reject(Object.assign(new Error(`${what} tidak menjawab`), { code: 'ETIMEDOUT' })), TIMEOUT_MS)),
  ])
}

/** Logs in for real: SMTP with a handshake, IMAP by opening a session. */
export const realVerifier: Verifier = {
  async smtp(server) {
    const transport = nodemailer.createTransport({
      host: server.host,
      port: server.port,
      secure: server.secure,
      auth: { user: server.user, pass: server.pass },
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    })
    try {
      await withTimeout(transport.verify(), `Server SMTP ${server.host}`)
    } finally {
      transport.close()
    }
  },
  async imap(server) {
    const client = new ImapFlow({
      host: server.host,
      port: server.port,
      secure: server.secure,
      auth: { user: server.user, pass: server.pass },
      logger: false,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    })
    await withTimeout(client.connect(), `Server IMAP ${server.host}`)
    await client.logout().catch(() => {})
  },
}

/** True when the server was reached but refused the login, so other servers are pointless. */
function isAuthFailure(err: unknown): boolean {
  const e = err as { code?: string; responseCode?: number; authenticationFailed?: boolean; responseText?: string; message?: string }
  return (
    e?.code === 'EAUTH' ||
    e?.responseCode === 535 ||
    e?.authenticationFailed === true ||
    /AUTHENTICATIONFAILED|invalid credentials|authentication failed|username and password not accepted/i.test(
      `${e?.responseText ?? ''} ${e?.message ?? ''}`,
    )
  )
}

async function firstWorking(
  kind: 'SMTP' | 'IMAP',
  candidates: HostPort[],
  login: (server: MailServer) => Promise<void>,
  user: string,
  pass: string,
  secureDefault: (port: number) => boolean,
): Promise<{ ok: true; server: HostPort } | { ok: false; auth: boolean; error: string }> {
  let lastError = ''
  for (const candidate of candidates) {
    try {
      await login({ ...candidate, secure: secureDefault(candidate.port), user, pass })
      return { ok: true, server: candidate }
    } catch (err) {
      if (isAuthFailure(err)) return { ok: false, auth: true, error: `Login ${kind} ditolak oleh ${candidate.host}` }
      lastError = `${candidate.host}:${candidate.port} (${err instanceof Error ? err.message : String(err)})`
    }
  }
  return { ok: false, auth: false, error: `Server ${kind} tidak ditemukan. Terakhir dicoba: ${lastError}` }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Connects a mailbox from an address and password: finds its SMTP and IMAP servers, logs in
 * to both, then saves the account with the password encrypted. Reading starts from new mail.
 */
export async function connectEmailAccount(
  db: Db,
  input: ConnectInput,
  secret: string,
  deps: { verifier?: Verifier; lookupMx?: MxLookup } = {},
): Promise<{ ok: true; account: Omit<StoredEmailAccount, 'passwordEnc'> } | { ok: false; error: string }> {
  const address = input.address.trim().toLowerCase()
  if (!EMAIL.test(address)) return { ok: false, error: 'Alamat email tidak valid' }
  if (!input.password) return { ok: false, error: 'Isi password email' }
  const verifier = deps.verifier ?? realVerifier

  const guess = await guessServers(address, deps.lookupMx)
  const smtpCandidates = input.smtpHost ? [{ host: input.smtpHost.trim(), port: input.smtpPort || 465 }] : guess.smtp
  const imapCandidates = input.imapHost ? [{ host: input.imapHost.trim(), port: input.imapPort || 993 }] : guess.imap
  const authHint = guess.hint ? ` ${guess.hint}` : ' Cek lagi password-nya.'

  const smtp = await firstWorking('SMTP', smtpCandidates, (s) => verifier.smtp(s), address, input.password, (p) => p === 465)
  if (!smtp.ok) return { ok: false, error: smtp.auth ? `${smtp.error}.${authHint}` : `${smtp.error}. Isi server SMTP secara manual di Pengaturan server.` }
  const imap = await firstWorking('IMAP', imapCandidates, (s) => verifier.imap(s), address, input.password, (p) => p === 993)
  if (!imap.ok) return { ok: false, error: imap.auth ? `${imap.error}.${authHint}` : `${imap.error}. Isi server IMAP secara manual di Pengaturan server.` }

  const account: StoredEmailAccount = {
    address,
    fromName: input.fromName?.trim() || null,
    smtpHost: smtp.server.host,
    smtpPort: smtp.server.port,
    imapHost: imap.server.host,
    imapPort: imap.server.port,
    user: address,
    passwordEnc: encryptSecret(input.password, secret),
  }
  updateSettings(db, {
    emailAccount: account,
    // A new mailbox: start reading from its newest mail, forget the old one's errors.
    emailImapUid: null,
    emailImapUidValidity: null,
    emailLastCheckAt: null,
    emailLastError: null,
  })
  const { passwordEnc: _hidden, ...visible } = account
  return { ok: true, account: visible }
}

export function disconnectEmailAccount(db: Db): void {
  updateSettings(db, { emailAccount: null, emailImapUid: null, emailImapUidValidity: null, emailLastCheckAt: null, emailLastError: null })
}

/** Logs in to Gmail IMAP with an OAuth access token, to prove the grant works before saving. */
export async function verifyGmailImap(user: string, accessToken: string): Promise<void> {
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user, accessToken },
    logger: false,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  })
  await withTimeout(client.connect(), 'Server IMAP Gmail')
  await client.logout().catch(() => {})
}

/** Saves a Gmail account connected with Login dengan Google; the refresh token is encrypted. */
export async function connectGoogleAccount(
  db: Db,
  grant: GoogleGrant,
  secret: string,
  verify: (user: string, accessToken: string) => Promise<void> = verifyGmailImap,
): Promise<{ ok: true; address: string } | { ok: false; error: string }> {
  try {
    await verify(grant.email, grant.accessToken)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, error: `Gmail menolak akses IMAP (${message}). Pastikan IMAP aktif di pengaturan Gmail.` }
  }
  const account: StoredEmailAccount = {
    address: grant.email,
    fromName: grant.name,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    user: grant.email,
    passwordEnc: '',
    authType: 'google',
    refreshTokenEnc: encryptSecret(grant.refreshToken, secret),
  }
  updateSettings(db, { emailAccount: account, emailImapUid: null, emailImapUidValidity: null, emailLastCheckAt: null, emailLastError: null })
  return { ok: true, address: grant.email }
}
