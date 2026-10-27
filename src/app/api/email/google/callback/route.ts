import { timingSafeEqual } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { getAuthConfig } from '@/lib/auth/session'
import { getDb } from '@/lib/db/client'
import { connectGoogleAccount } from '@/lib/email/connect'
import { exchangeGoogleCode, GOOGLE_STATE_COOKIE, googleOAuthApp } from '@/lib/email/google'

function back(req: NextRequest, error?: string) {
  const url = new URL('/email', googleOAuthApp()?.redirectUri ?? req.url)
  url.search = error ? new URLSearchParams({ google_error: error }).toString() : 'google=ok'
  const res = NextResponse.redirect(url)
  res.cookies.set(GOOGLE_STATE_COOKIE, '', { path: '/api/email/google', maxAge: 0 })
  return res
}

function sameState(a: string | undefined, b: string | null): boolean {
  if (!a || !b || a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

/** Google sends the user back here with a code; it becomes the connected Gmail account. */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams
  if (params.get('error')) return back(req, params.get('error') === 'access_denied' ? 'Login Google dibatalkan.' : params.get('error')!)
  if (!sameState(req.cookies.get(GOOGLE_STATE_COOKIE)?.value, params.get('state'))) {
    return back(req, 'Sesi login Google kedaluwarsa. Klik Login dengan Google lagi.')
  }
  const app = googleOAuthApp()
  const secret = getAuthConfig()?.secret
  const code = params.get('code')
  if (!app || !secret || !code) return back(req, 'Login Google belum dikonfigurasi di server.')

  try {
    const grant = await exchangeGoogleCode(app, code)
    const result = await connectGoogleAccount((await getDb()), grant, secret)
    return result.ok ? back(req) : back(req, result.error)
  } catch (err) {
    return back(req, err instanceof Error ? err.message : String(err))
  }
}
