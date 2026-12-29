import { NextResponse, type NextRequest } from 'next/server'
import { getAuthConfig, SESSION_COOKIE, verifySessionToken } from '@/lib/auth/session'

// The SendWia webhook must stay reachable from outside; it verifies its own signature.
// The health check is for the container platform and reveals nothing; the privacy
// policy must be public for Google's OAuth consent screen. Checkout, its payment API and the
// gateways' webhooks are public for buyers on bot24jam.com.
// /api/wa-history and /api/shop are for the shop's server and check its key.
const PUBLIC_PATHS = ['/login', '/privacy', '/panduan', '/checkout', '/api/checkout', '/api/payments', '/icon_bank', '/api/auth/login', '/api/auth/desktop', '/api/webhook/sendwia', '/api/wa-history', '/api/shop', '/api/health', '/image']

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  // The landing page at the root is public; the dashboard lives at /dashboard.
  if (pathname === '/' || PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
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
  if (pathname !== '/dashboard') loginUrl.searchParams.set('next', `${pathname}${search}`)
  return NextResponse.redirect(loginUrl)
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
