import { NextResponse } from 'next/server'
import { createSessionToken, getAuthConfig, SESSION_COOKIE, SESSION_TTL_MS, verifySessionToken } from '@/lib/auth/session'

export const dynamic = 'force-dynamic'

/**
 * Sign-in for the desktop app: its launcher knows AUTH_SECRET and opens the window with a
 * two-minute token in the same format as the session cookie, so the owner never has to type the
 * password on their own PC. Without the secret no token can be made, so this is safe on the web too.
 */
export async function GET(req: Request) {
  const url = new URL(req.url)
  // Redirect on the host the browser used (localhost vs 127.0.0.1 hold different cookies).
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? url.host).split(',')[0].trim()
  const proto = (req.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '')).split(',')[0].trim()
  const base = `${proto}://${host}`
  const config = getAuthConfig()
  const user = config ? await verifySessionToken(url.searchParams.get('token') ?? undefined, config.secret) : null
  const next = url.searchParams.get('next') ?? '/dashboard'
  // Only paths on this site, never another domain.
  const target = next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard'
  if (!config || !user || user !== config.username) return NextResponse.redirect(new URL('/login', base))

  const res = NextResponse.redirect(new URL(target, base))
  res.cookies.set(SESSION_COOKIE, await createSessionToken(user, config.secret), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  })
  return res
}
