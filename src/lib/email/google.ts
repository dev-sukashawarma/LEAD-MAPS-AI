/**
 * "Login dengan Google" for Email AI: OAuth 2.0 with the full Gmail scope, so the existing
 * SMTP and IMAP code can sign in with XOAUTH2 instead of an app password.
 */
/** Short-lived cookie holding the OAuth state between the start and callback routes. */
export const GOOGLE_STATE_COOKIE = 'leadmap_google_state'

export const GOOGLE_SCOPES = ['https://mail.google.com/', 'openid', 'email', 'profile']

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'

export type GoogleOAuthApp = { clientId: string; clientSecret: string; redirectUri: string }

/** The OAuth client from the environment; null until GOOGLE_OAUTH_* and APP_URL are set. */
export function googleOAuthApp(env: Record<string, string | undefined> = process.env): GoogleOAuthApp | null {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim()
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim()
  const appUrl = env.APP_URL?.trim().replace(/\/+$/, '')
  if (!clientId || !clientSecret || !appUrl) return null
  return { clientId, clientSecret, redirectUri: `${appUrl}/api/email/google/callback` }
}

export function googleAuthUrl(app: GoogleOAuthApp, state: string): string {
  const params = new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: app.redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    // A refresh token, every time, so the worker can keep reading and sending.
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  })
  return `${AUTH_URL}?${params}`
}

type TokenResponse = {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  id_token?: string
  scope?: string
  error?: string
  error_description?: string
}

async function tokenRequest(body: Record<string, string>, fetchImpl: typeof fetch): Promise<TokenResponse> {
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  })
  const data = (await res.json().catch(() => ({}))) as TokenResponse
  if (!res.ok || data.error) throw new Error(`Google menolak: ${data.error_description || data.error || `HTTP ${res.status}`}`)
  return data
}

/** Reads the signed-in account from the ID token, which came straight from Google's token endpoint. */
function idTokenClaims(idToken: string | undefined): { email?: string; name?: string; email_verified?: boolean } {
  const payload = idToken?.split('.')[1]
  if (!payload) return {}
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return {}
  }
}

export type GoogleGrant = { email: string; name: string | null; refreshToken: string; accessToken: string; expiresAt: number }

export async function exchangeGoogleCode(
  app: GoogleOAuthApp,
  code: string,
  fetchImpl: typeof fetch = globalThis.fetch,
  now: number = Date.now(),
): Promise<GoogleGrant> {
  const data = await tokenRequest(
    { code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: app.redirectUri, grant_type: 'authorization_code' },
    fetchImpl,
  )
  if (!data.scope?.split(' ').includes('https://mail.google.com/')) {
    throw new Error('Izin akses Gmail tidak dicentang. Ulangi dan centang izin "baca, tulis, kirim email".')
  }
  if (!data.refresh_token || !data.access_token) throw new Error('Google tidak memberi token. Ulangi login.')
  const claims = idTokenClaims(data.id_token)
  if (!claims.email) throw new Error('Alamat email tidak terbaca dari akun Google.')
  return {
    email: claims.email.toLowerCase(),
    name: claims.name ?? null,
    refreshToken: data.refresh_token,
    accessToken: data.access_token,
    expiresAt: now + (data.expires_in ?? 3600) * 1000,
  }
}

const cachedTokens = new Map<string, { token: string; expiresAt: number }>()

/** A valid access token for IMAP, refreshed a minute before it expires. */
export async function googleAccessToken(
  app: Pick<GoogleOAuthApp, 'clientId' | 'clientSecret'>,
  refreshToken: string,
  fetchImpl: typeof fetch = globalThis.fetch,
  now: number = Date.now(),
): Promise<string> {
  const cached = cachedTokens.get(refreshToken)
  if (cached && cached.expiresAt - 60_000 > now) return cached.token
  const data = await tokenRequest(
    { client_id: app.clientId, client_secret: app.clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' },
    fetchImpl,
  )
  if (!data.access_token) throw new Error('Google tidak memberi access token. Hubungkan ulang akun Google.')
  cachedTokens.set(refreshToken, { token: data.access_token, expiresAt: now + (data.expires_in ?? 3600) * 1000 })
  return data.access_token
}

/** Best effort: tells Google the app no longer needs access. */
export async function revokeGoogleToken(token: string, fetchImpl: typeof fetch = globalThis.fetch): Promise<void> {
  await fetchImpl(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(() => {})
}
