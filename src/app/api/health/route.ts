import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { MAIN_WORKSPACE, workspaceDb } from '@/lib/workspaces'

export const dynamic = 'force-dynamic'

/** Liveness for Docker/Coolify: the server answers and the database opens. */
export function GET() {
  try {
    workspaceDb(MAIN_WORKSPACE).run(sql`select 1`)
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 })
  }
}
