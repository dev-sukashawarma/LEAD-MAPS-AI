import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MailServer } from '@/lib/email/config'
import { resolveEmailConfig } from '@/lib/email/config'
import { connectEmailAccount, disconnectEmailAccount, type Verifier } from '@/lib/email/connect'
import { guessServers } from '@/lib/email/detect'
import { decryptSecret, encryptSecret } from '@/lib/email/secret'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { testDb } from '../helpers/db'

const SECRET = 'test-auth-secret'

afterEach(() => vi.unstubAllEnvs())

describe('email password encryption', () => {
  it('round-trips with the same secret and fails with another', () => {
    const sealed = encryptSecret('rahasia-123', SECRET)
    expect(sealed).not.toContain('rahasia')
    expect(decryptSecret(sealed, SECRET)).toBe('rahasia-123')
    expect(() => decryptSecret(sealed, 'other')).toThrow()
  })
})

describe('guessing mail servers', () => {
  const noMx = async () => []

  it('knows the big providers by domain', async () => {
    expect(await guessServers('owner@gmail.com', noMx)).toMatchObject({
      provider: 'Gmail',
      smtp: [{ host: 'smtp.gmail.com', port: 465 }],
      imap: [{ host: 'imap.gmail.com', port: 993 }],
      hint: expect.stringContaining('App Password'),
    })
    expect((await guessServers('a@outlook.com', noMx)).smtp).toEqual([{ host: 'smtp.office365.com', port: 587 }])
  })

  it('recognises a hosted domain from its MX records', async () => {
    const mx = async () => [
      { exchange: 'mx2.hostinger.com', priority: 10 },
      { exchange: 'mx1.hostinger.com', priority: 5 },
    ]
    expect(await guessServers('maulana@pantaureview.com', mx)).toMatchObject({
      provider: 'Hostinger',
      smtp: [{ host: 'smtp.hostinger.com', port: 465 }],
      imap: [{ host: 'imap.hostinger.com', port: 993 }],
    })
    const workspace = async () => [{ exchange: 'aspmx.l.google.com.', priority: 1 }]
    expect((await guessServers('hi@company.id', workspace)).provider).toBe('Gmail')
  })

  it('falls back to the usual names for self-hosted mail', async () => {
    const guess = await guessServers('info@tokoku.id', noMx)
    expect(guess.provider).toBeNull()
    expect(guess.smtp[0]).toEqual({ host: 'smtp.tokoku.id', port: 465 })
    expect(guess.imap.map((s) => s.host)).toEqual(['imap.tokoku.id', 'mail.tokoku.id'])
  })
})

function fakeVerifier(opts: { smtpOk?: (s: MailServer) => boolean; imapOk?: (s: MailServer) => boolean; authFail?: boolean } = {}) {
  const tried: string[] = []
  const check = (kind: string, ok?: (s: MailServer) => boolean) => async (s: MailServer) => {
    tried.push(`${kind} ${s.host}:${s.port}${s.secure ? ' ssl' : ''}`)
    if (opts.authFail) throw Object.assign(new Error('Invalid login: 535 Authentication failed'), { code: 'EAUTH', responseCode: 535 })
    if (ok && !ok(s)) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
  }
  const verifier: Verifier = { smtp: check('smtp', opts.smtpOk), imap: check('imap', opts.imapOk) }
  return { verifier, tried }
}

describe('connecting a mailbox', () => {
  const mx = async () => [{ exchange: 'mx1.hostinger.com', priority: 5 }]

  it('detects servers, logs in to both, and saves the password encrypted', async () => {
    const db = testDb()
    updateSettings(db, { emailImapUid: 99, emailLastError: 'old' })
    const { verifier, tried } = fakeVerifier()
    const result = await connectEmailAccount(
      db,
      { address: ' Maulana@PantauReview.com ', password: 'pw-123', fromName: 'Maulana dari PantauReview' },
      SECRET,
      { verifier, lookupMx: mx },
    )
    expect(result).toEqual({
      ok: true,
      account: {
        address: 'maulana@pantaureview.com',
        fromName: 'Maulana dari PantauReview',
        smtpHost: 'smtp.hostinger.com',
        smtpPort: 465,
        imapHost: 'imap.hostinger.com',
        imapPort: 993,
        user: 'maulana@pantaureview.com',
      },
    })
    expect(tried).toEqual(['smtp smtp.hostinger.com:465 ssl', 'imap imap.hostinger.com:993 ssl'])
    const s = getSettings(db)
    expect(s.emailAccount!.passwordEnc).not.toContain('pw-123')
    expect(decryptSecret(s.emailAccount!.passwordEnc, SECRET)).toBe('pw-123')
    expect(s).toMatchObject({ emailImapUid: null, emailLastError: null })
  })

  it('tries the next server when one cannot be reached', async () => {
    const db = testDb()
    const { verifier } = fakeVerifier({ smtpOk: (s) => s.host === 'mail.tokoku.id', imapOk: (s) => s.host === 'mail.tokoku.id' })
    const result = await connectEmailAccount(db, { address: 'info@tokoku.id', password: 'x' }, SECRET, { verifier, lookupMx: async () => [] })
    expect(result).toMatchObject({ ok: true, account: { smtpHost: 'mail.tokoku.id', smtpPort: 465, imapHost: 'mail.tokoku.id' } })
  })

  it('stops at a refused login and explains app passwords for Gmail', async () => {
    const db = testDb()
    const { verifier, tried } = fakeVerifier({ authFail: true })
    const result = await connectEmailAccount(db, { address: 'owner@gmail.com', password: 'wrong' }, SECRET, { verifier, lookupMx: async () => [] })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error).toMatch(/Login SMTP ditolak.*App Password/)
    expect(tried).toHaveLength(1)
    expect(getSettings(db).emailAccount).toBeNull()
  })

  it('uses manual servers when given, and rejects bad input', async () => {
    const db = testDb()
    const { verifier, tried } = fakeVerifier()
    await connectEmailAccount(
      db,
      { address: 'a@b.id', password: 'x', smtpHost: 'smtp.custom.id', smtpPort: 587, imapHost: 'imap.custom.id', imapPort: 143 },
      SECRET,
      { verifier, lookupMx: async () => [] },
    )
    expect(tried).toEqual(['smtp smtp.custom.id:587', 'imap imap.custom.id:143'])
    expect(await connectEmailAccount(db, { address: 'bukan-email', password: 'x' }, SECRET, { verifier })).toEqual({ ok: false, error: 'Alamat email tidak valid' })
  })

  it('makes the connected account the active mailbox, ahead of env, until disconnected', async () => {
    vi.stubEnv('APP_USERNAME', 'admin')
    vi.stubEnv('APP_PASSWORD', 'pw')
    vi.stubEnv('AUTH_SECRET', SECRET)
    const db = testDb()
    const env = { SMTP_HOST: 'smtp.env.id', SMTP_USER: 'env@env.id', SMTP_PASSWORD: 'e', IMAP_HOST: 'imap.env.id' }
    expect(resolveEmailConfig(db, env)!.from).toBe('env@env.id')
    await connectEmailAccount(db, { address: 'maulana@pantaureview.com', password: 'pw-123' }, SECRET, {
      verifier: fakeVerifier().verifier,
      lookupMx: mx,
    })
    const config = resolveEmailConfig(db, env)!
    expect(config).toMatchObject({ from: 'maulana@pantaureview.com', smtp: { host: 'smtp.hostinger.com', pass: 'pw-123', secure: true } })
    disconnectEmailAccount(db)
    expect(resolveEmailConfig(db, {})).toBeNull()
  })
})
