import { timingSafeEqual } from 'node:crypto'

export const SESSION_COOKIE = 'leadmap_session'
export const SESSION_TTL_MS = 7 * 24 * 60 * 60_000

export type AuthConfig = { username: string; password: string; secret: string }

/** Single-user credentials from env. Null means login is not configured yet. */
export function getAuthConfig(): AuthConfig | null {
  const username = process.env.APP_USERNAME
  const password = process.env.APP_PASSWORD
  if (!username || !password) return null
  // Signing with the password when no AUTH_SECRET is set keeps setup to two vars;
  // changing the password then also logs out existing sessions.
  return { username, password, secret: process.env.AUTH_SECRET || password }
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

export function checkCredentials(input: { username: string; password: string }, config: AuthConfig): boolean {
  // Evaluate both comparisons so timing does not reveal which field was wrong.
  const userOk = safeEqual(input.username, config.username)
  const passOk = safeEqual(input.password, config.password)
  return userOk && passOk
}

async function sign(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  return Buffer.from(mac).toString('base64url')
}

export async function createSessionToken(username: string, secret: string, now = Date.now()): Promise<string> {
  const payload = `${Buffer.from(username).toString('base64url')}.${now + SESSION_TTL_MS}`
  return `${payload}.${await sign(payload, secret)}`
}

export async function verifySessionToken(
  token: string | undefined,
  secret: string,
  now = Date.now(),
): Promise<string | null> {
  const parts = token?.split('.')
  if (!parts || parts.length !== 3) return null
  const [user, expires, mac] = parts
  if (!safeEqual(mac, await sign(`${user}.${expires}`, secret))) return null
  if (!(Number(expires) > now)) return null
  return Buffer.from(user, 'base64url').toString()
}
