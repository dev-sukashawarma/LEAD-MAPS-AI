import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isAdmin } from '@/lib/auth/current-user'
import { getAuthConfig } from '@/lib/auth/session'
import { createAppUser, listAppUsers } from '@/lib/auth/users'
import { MAIN_WORKSPACE, workspaceDb } from '@/lib/workspaces'

const forbidden = () => NextResponse.json({ error: 'Hanya admin yang bisa mengelola akun' }, { status: 403 })

/** Extra logins, each with its own workspace. Admin only. */
export async function GET() {
  if (!(await isAdmin())) return forbidden()
  return NextResponse.json({ admin: getAuthConfig()?.username ?? null, users: listAppUsers(workspaceDb(MAIN_WORKSPACE)) })
}

const createSchema = z.object({ username: z.string().max(40), password: z.string().max(200) })

export async function POST(req: Request) {
  if (!(await isAdmin())) return forbidden()
  const parsed = createSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Isi username dan password' }, { status: 400 })
  const main = workspaceDb(MAIN_WORKSPACE)
  const result = createAppUser(main, parsed.data, [getAuthConfig()?.username ?? ''])
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
  // Opening the workspace creates its database now, so the first login is instant.
  workspaceDb(result.user.workspace)
  return NextResponse.json({ id: result.user.id, username: result.user.username }, { status: 201 })
}
