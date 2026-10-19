import { cookies } from 'next/headers'
import { getAuthConfig, SESSION_COOKIE, verifySessionToken } from './session'

/** Username of the logged-in user for server components (the proxy already enforces login). */
export async function getCurrentUser(): Promise<string | null> {
  const config = getAuthConfig()
  if (!config) return null
  const store = await cookies()
  return verifySessionToken(store.get(SESSION_COOKIE)?.value, config.secret)
}
