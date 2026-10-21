import { NextResponse, type NextRequest } from 'next/server'
import { getAuthConfig, SESSION_COOKIE, verifySessionToken } from '@/lib/auth/session'

// The WhatsApp webhook must stay reachable by Meta; it verifies its own signature.
// The health check is for the container platform and reveals nothing; the privacy
// policy must be public for Google's OAuth consent screen.
const PUBLIC_PATHS = ['/login', '/privacy', '/api/auth/login', '/api/webhook/whatsapp', '/api/health']

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return NextResponse.next()
  }

  const config = getAuthConfig()
  const user = config
    ? await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value, config.secret)
    : null
  if (user) return NextResponse.next()

  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'Belum login' }, { status: 401 })
  }
  const loginUrl = new URL('/login', request.url)
  if (pathname !== '/') loginUrl.searchParams.set('next', `${pathname}${search}`)
  return NextResponse.redirect(loginUrl)
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
