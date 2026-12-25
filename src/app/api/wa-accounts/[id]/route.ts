import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { accountView, deleteWaAccount, getWaAccount, updateWaAccount } from '@/lib/wa-accounts/repo'

type Params = { params: Promise<{ id: string }> }

const labelSchema = z.object({ label: z.string().trim().max(40).nullable() })

/** Renames a number ("CS 1"), only in this app. */
export async function PATCH(req: Request, { params }: Params) {
  const id = Number((await params).id)
  const parsed = labelSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Nama nomor maksimal 40 karakter' }, { status: 400 })
  const db = await getDb()
  if (!getWaAccount(db, id)) return NextResponse.json({ error: 'Nomor tidak ditemukan' }, { status: 404 })
  updateWaAccount(db, id, { label: parsed.data.label || null })
  return NextResponse.json(await accountView(getWaAccount(db, id)!))
}

/** Forgets a number that is no longer connected. A connected one would come back at the next sync. */
export async function DELETE(_req: Request, { params }: Params) {
  const id = Number((await params).id)
  const db = await getDb()
  const account = getWaAccount(db, id)
  if (!account) return NextResponse.json({ error: 'Nomor tidak ditemukan' }, { status: 404 })
  if (account.status === 'connected') {
    return NextResponse.json({ error: 'Nomor ini masih terhubung. Lepas nomornya di SendWia dulu.' }, { status: 400 })
  }
  deleteWaAccount(db, id)
  return NextResponse.json({ ok: true })
}
