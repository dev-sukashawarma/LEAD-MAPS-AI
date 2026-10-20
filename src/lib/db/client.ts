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

const globalForDb = globalThis as unknown as { __leadmapDb?: Db }

export function getDb(): Db {
  globalForDb.__leadmapDb ??= createDb(process.env.DATABASE_PATH ?? './data/leadmap.db')
  return globalForDb.__leadmapDb
}