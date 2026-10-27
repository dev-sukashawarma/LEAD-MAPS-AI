import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isAdmin } from '@/lib/auth/current-user'
import { deleteAppUser, setAppUserPassword } from '@/lib/auth/users'
import { MAIN_WORKSPACE, workspaceDb } from '@/lib/workspaces'

type Params = { params: Promise<{ id: string }> }

const forbidden = () => NextResponse.json({ error: 'Hanya admin yang bisa mengelola akun' }, { status: 403 })
const passwordSchema = z.object({ password: z.string().max(200) })

/** New password for a login. */
export async function PATCH(req: Request, { params }: Params) {
  if (!(await isAdmin())) return forbidden()
  const parsed = passwordSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Isi password baru' }, { status: 400 })
  const result = setAppUserPassword(workspaceDb(MAIN_WORKSPACE), Number((await params).id), parsed.data.password)
  return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.error }, { status: 400 })
}

/** Removes a login. Its workspace data stays on the server. */
export async function DELETE(_req: Request, { params }: Params) {
  if (!(await isAdmin())) return forbidden()
  if (!deleteAppUser(workspaceDb(MAIN_WORKSPACE), Number((await params).id))) {
    return NextResponse.json({ error: 'Akun tidak ditemukan' }, { status: 404 })
  }
  return NextResponse.json({ ok: true })
}
