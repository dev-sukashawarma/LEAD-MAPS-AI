import { cookies } from 'next/headers'
import { MAIN_WORKSPACE, workspaceDb } from '@/lib/workspaces'
import { getAuthConfig, SESSION_COOKIE, verifySessionToken } from './session'
import { findAppUser } from './users'

/** Username of the logged-in user for server components (the proxy already enforces login). */
export async function getCurrentUser(): Promise<string | null> {
  const config = getAuthConfig()
  if (!config) return null
  const store = await cookies()
  return verifySessionToken(store.get(SESSION_COOKIE)?.value, config.secret)
}

/** Workspace of a username: main for the admin from the environment, else that login's own. */
export function workspaceOf(username: string | null): string | null {
  if (!username) return null
  if (username === getAuthConfig()?.username) return MAIN_WORKSPACE
  return findAppUser(workspaceDb(MAIN_WORKSPACE), username)?.workspace ?? null
}

/** Workspace of the logged-in user; null when nobody is logged in or the login was removed. */
export async function requestWorkspace(): Promise<string | null> {
  return workspaceOf(await getCurrentUser())
}

/** Only the admin (APP_USERNAME) manages the other logins. */
export async function isAdmin(): Promise<boolean> {
  const user = await getCurrentUser()
  return user !== null && user === getAuthConfig()?.username
}
