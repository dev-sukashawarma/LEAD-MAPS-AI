import path from 'node:path'
import { asc } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { appUsers } from '@/lib/db/schema'

/** The admin's workspace (APP_USERNAME), stored where the single database always was. */
export const MAIN_WORKSPACE = 'main'

const mainDbPath = () => process.env.DATABASE_PATH ?? './data/leadmap.db'

/** Folder of a workspace other than main, next to the main database. */
function workspaceDir(slug: string): string {
  return path.join(path.dirname(mainDbPath()), 'workspaces', slug)
}

export function workspaceDbPath(slug: string): string {
  return slug === MAIN_WORKSPACE ? mainDbPath() : path.join(workspaceDir(slug), 'leadmap.db')
}

/** First WhatsApp login folder of a workspace; its other numbers get folders next to it. */
export function workspaceSessionDir(slug: string): string {
  return slug === MAIN_WORKSPACE
    ? process.env.WA_SESSION_DIR || path.join(process.cwd(), 'data', 'wa-session')
    : path.join(workspaceDir(slug), 'wa-session')
}

const globalForWorkspaces = globalThis as unknown as { __leadmapWorkspaceDbs?: Map<string, Db> }

/** The database of one workspace, opened (and migrated) once per process. */
export function workspaceDb(slug: string): Db {
  const dbs = (globalForWorkspaces.__leadmapWorkspaceDbs ??= new Map())
  let db = dbs.get(slug)
  if (!db) {
    db = createDb(workspaceDbPath(slug))
    dbs.set(slug, db)
  }
  return db
}

/** Every workspace: main first, then one per extra login. */
export function listWorkspaces(): string[] {
  const rows = workspaceDb(MAIN_WORKSPACE).select({ workspace: appUsers.workspace }).from(appUsers).orderBy(asc(appUsers.id)).all()
  return [MAIN_WORKSPACE, ...rows.map((r) => r.workspace)]
}
