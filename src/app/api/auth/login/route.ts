import { NextResponse } from 'next/server'
import { z } from 'zod'
import {
  checkCredentials,
  createSessionToken,
  getAuthConfig,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from '@/lib/auth/session'

const schema = z.object({ username: z.string(), password: z.string() })

export async function POST(req: Request) {
  const config = getAuthConfig()
  if (!config) {
    return NextResponse.json(
      { error: 'Login belum dikonfigurasi. Isi APP_USERNAME dan APP_PASSWORD di .env.local, lalu restart server.' },
      { status: 503 },
    )
  }

  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success || !checkCredentials(parsed.data, config)) {
    // Slow down password guessing.
    await new Promise((resolve) => setTimeout(resolve, 600))
    return NextResponse.json({ error: 'Username atau password salah' }, { status: 401 })
  }

  const res = NextResponse.json({ ok: true })
  res.cookies.set(SESSION_COOKIE, await createSessionToken(config.username, config.secret), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  })
  return res
}
