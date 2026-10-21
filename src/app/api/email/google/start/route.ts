import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { GOOGLE_STATE_COOKIE, googleAuthUrl, googleOAuthApp } from '@/lib/email/google'

/** Starts Login dengan Google: a one-time state against forged callbacks, then off to Google. */
export function GET(req: Request) {
  const app = googleOAuthApp()
  if (!app) return NextResponse.redirect(new URL('/email?google_error=belum_dikonfigurasi', req.url))
  const state = randomBytes(24).toString('hex')
  const res = NextResponse.redirect(googleAuthUrl(app, state))
  res.cookies.set(GOOGLE_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: app.redirectUri.startsWith('https://'),
    path: '/api/email/google',
    maxAge: 600,
  })
  return res
}
