import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { asc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { appUsers, type AppUser } from '@/lib/db/schema'

const KEY_LENGTH = 64

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('base64url')
  return `scrypt$${salt}$${scryptSync(password, salt, KEY_LENGTH).toString('base64url')}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split('$')
  if (scheme !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64url')
  const actual = scryptSync(password, salt, expected.length)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** Lowercase letters, digits and dashes; also the workspace folder name. */
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9-]{2,31}$/

export function listAppUsers(db: Db): Pick<AppUser, 'id' | 'username' | 'createdAt'>[] {
  return db
    .select({ id: appUsers.id, username: appUsers.username, createdAt: appUsers.createdAt })
    .from(appUsers)
    .orderBy(asc(appUsers.id))
    .all()
}

export function findAppUser(db: Db, username: string): AppUser | undefined {
  return db.select().from(appUsers).where(eq(appUsers.username, username.trim().toLowerCase())).get()
}

export function createAppUser(
  db: Db,
  input: { username: string; password: string },
  reserved: string[] = [],
): { ok: true; user: AppUser } | { ok: false; error: string } {
  const username = input.username.trim().toLowerCase()
  if (!USERNAME_PATTERN.test(username)) {
    return { ok: false, error: 'Username 3–32 karakter: huruf kecil, angka, atau tanda minus' }
  }
  if (input.password.length < 8) return { ok: false, error: 'Password minimal 8 karakter' }
  if (reserved.map((r) => r.toLowerCase()).includes(username) || username === 'main' || findAppUser(db, username)) {
    return { ok: false, error: 'Username itu sudah dipakai' }
  }
  const user = db
    .insert(appUsers)
    .values({ username, passwordHash: hashPassword(input.password), workspace: username })
    .returning()
    .get()
  return { ok: true, user }
}

export function setAppUserPassword(db: Db, id: number, password: string): { ok: true } | { ok: false; error: string } {
  if (password.length < 8) return { ok: false, error: 'Password minimal 8 karakter' }
  const changed = db.update(appUsers).set({ passwordHash: hashPassword(password) }).where(eq(appUsers.id, id)).run().changes
  return changed ? { ok: true } : { ok: false, error: 'Akun tidak ditemukan' }
}

/** Removes the login; its workspace data stays on disk so nothing is lost by accident. */
export function deleteAppUser(db: Db, id: number): boolean {
  return db.delete(appUsers).where(eq(appUsers.id, id)).run().changes > 0
}
