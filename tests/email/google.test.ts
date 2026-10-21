import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveEmailConfig } from '@/lib/email/config'
import { connectGoogleAccount } from '@/lib/email/connect'
import { exchangeGoogleCode, googleAccessToken, googleAuthUrl, googleOAuthApp } from '@/lib/email/google'
import { decryptSecret } from '@/lib/email/secret'
import { getSettings } from '@/lib/settings/repo'
import { testDb } from '../helpers/db'

const SECRET = 'test-auth-secret'
const APP = { clientId: 'cid.apps.googleusercontent.com', clientSecret: 'csecret', redirectUri: 'https://leadmapsai.akbaralatas.com/api/email/google/callback' }

afterEach(() => vi.unstubAllEnvs())

const idToken = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`

function fakeFetch(responses: object[]) {
  const calls: { url: string; body: string }[] = []
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body) })
    return new Response(JSON.stringify(responses.shift() ?? {}), { status: 200 })
  }) as unknown as typeof fetch
  return { impl, calls }
}

describe('Google OAuth app', () => {
  it('needs client id, secret and APP_URL, and builds the callback address from APP_URL', () => {
    expect(googleOAuthApp({})).toBeNull()
    expect(
      googleOAuthApp({ GOOGLE_OAUTH_CLIENT_ID: 'id', GOOGLE_OAUTH_CLIENT_SECRET: 's', APP_URL: 'https://leadmapsai.akbaralatas.com/' }),
    ).toEqual({ clientId: 'id', clientSecret: 's', redirectUri: 'https://leadmapsai.akbaralatas.com/api/email/google/callback' })
  })

  it('asks for offline Gmail access with the state', () => {
    const url = new URL(googleAuthUrl(APP, 'st4te'))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: APP.clientId,
      redirect_uri: APP.redirectUri,
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent',
      state: 'st4te',
    })
    expect(url.searchParams.get('scope')).toContain('https://mail.google.com/')
  })
})

describe('exchanging the Google code', () => {
  it('returns the account email, name and tokens', async () => {
    const { impl, calls } = fakeFetch([
      {
        access_token: 'at',
        refresh_token: 'rt',
        expires_in: 3600,
        scope: 'openid https://mail.google.com/ email',
        id_token: idToken({ email: 'Owner@Gmail.com', name: 'Maulana' }),
      },
    ])
    const grant = await exchangeGoogleCode(APP, 'code-1', impl, 1_000)
    expect(grant).toEqual({ email: 'owner@gmail.com', name: 'Maulana', refreshToken: 'rt', accessToken: 'at', expiresAt: 3_601_000 })
    expect(calls[0].url).toBe('https://oauth2.googleapis.com/token')
    expect(calls[0].body).toContain('grant_type=authorization_code')
    expect(calls[0].body).toContain('code=code-1')
  })

  it('refuses a grant without Gmail access', async () => {
    const { impl } = fakeFetch([{ access_token: 'at', refresh_token: 'rt', scope: 'openid email', id_token: idToken({ email: 'a@gmail.com' }) }])
    await expect(exchangeGoogleCode(APP, 'c', impl)).rejects.toThrow(/Izin akses Gmail/)
  })
})

describe('Google access tokens', () => {
  it('refreshes once and reuses the token until a minute before expiry', async () => {
    const { impl, calls } = fakeFetch([
      { access_token: 'a1', expires_in: 3600 },
      { access_token: 'a2', expires_in: 3600 },
    ])
    expect(await googleAccessToken(APP, 'refresh-x', impl, 0)).toBe('a1')
    expect(await googleAccessToken(APP, 'refresh-x', impl, 3_000_000)).toBe('a1')
    expect(await googleAccessToken(APP, 'refresh-x', impl, 3_560_000)).toBe('a2')
    expect(calls).toHaveLength(2)
    expect(calls[0].body).toContain('grant_type=refresh_token')
  })
})

describe('connecting Gmail with Google', () => {
  const grant = { email: 'owner@gmail.com', name: 'Maulana', refreshToken: 'rt-secret', accessToken: 'at', expiresAt: 0 }

  it('checks IMAP, saves the refresh token encrypted, and becomes the active mailbox', async () => {
    vi.stubEnv('APP_USERNAME', 'admin')
    vi.stubEnv('APP_PASSWORD', 'pw')
    vi.stubEnv('AUTH_SECRET', SECRET)
    vi.stubEnv('GOOGLE_OAUTH_CLIENT_ID', APP.clientId)
    vi.stubEnv('GOOGLE_OAUTH_CLIENT_SECRET', APP.clientSecret)
    vi.stubEnv('APP_URL', 'https://leadmapsai.akbaralatas.com')
    const db = testDb()
    const checked: string[] = []
    expect(await connectGoogleAccount(db, grant, SECRET, async (user, token) => void checked.push(`${user}:${token}`))).toEqual({
      ok: true,
      address: 'owner@gmail.com',
    })
    expect(checked).toEqual(['owner@gmail.com:at'])
    const account = getSettings(db).emailAccount!
    expect(account).toMatchObject({ authType: 'google', smtpHost: 'smtp.gmail.com', imapHost: 'imap.gmail.com', passwordEnc: '' })
    expect(account.refreshTokenEnc).not.toContain('rt-secret')
    expect(decryptSecret(account.refreshTokenEnc!, SECRET)).toBe('rt-secret')

    expect(resolveEmailConfig(db, {})).toMatchObject({
      from: 'owner@gmail.com',
      fromName: 'Maulana',
      oauth: { clientId: APP.clientId, clientSecret: APP.clientSecret, refreshToken: 'rt-secret' },
      smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
    })
  })

  it('reports an IMAP refusal and saves nothing', async () => {
    const db = testDb()
    const result = await connectGoogleAccount(db, grant, SECRET, async () => {
      throw new Error('IMAP disabled')
    })
    expect(result.ok).toBe(false)
    expect(getSettings(db).emailAccount).toBeNull()
  })
})
