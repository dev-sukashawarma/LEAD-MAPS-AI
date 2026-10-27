import { mkdirSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import * as schema from './schema'

export type Db = BetterSQLite3Database<typeof schema>

export function createDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true })
  const sqlite = new Database(file)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('busy_timeout = 5000')
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle({ client: sqlite, schema })
  migrate(db, { migrationsFolder: path.join(process.cwd(), 'drizzle') })
  return db
}

/**
 * The database of the logged-in user's workspace. Web requests use this; the worker and the
 * WhatsApp webhook pick a workspace explicitly (see lib/workspaces).
 */
export async function getDb(): Promise<Db> {
  // Imported lazily: next/headers only exists inside a Next.js request.
  const { requestWorkspace } = await import('@/lib/auth/current-user')
  const { workspaceDb } = await import('@/lib/workspaces')
  const slug = await requestWorkspace()
  if (!slug) throw new UnauthorizedError()
  return workspaceDb(slug)
}

export class UnauthorizedError extends Error {
  constructor() {
    super('Belum login')
    this.name = 'UnauthorizedError'
  }
}
