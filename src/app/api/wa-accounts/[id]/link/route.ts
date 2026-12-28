import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { whatsappAccess } from '@/lib/sendwia/server-keys'
import { accountView, getWaAccount, updateWaAccount } from '@/lib/wa-accounts/repo'

const schema = z.object({ action: z.enum(['connect', 'logout']) })

/** Links or unlinks the device that sends replies. The worker owns the connection; this only leaves it a command. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Aksi tidak valid' }, { status: 400 })
  if ((await whatsappAccess()) === 'closed') return NextResponse.json({ error: 'WhatsApp di aplikasi ini dikelola admin' }, { status: 403 })
  const db = await getDb()
  const account = getWaAccount(db, id)
  if (!account) return NextResponse.json({ error: 'Nomor tidak ditemukan' }, { status: 404 })
  if (parsed.data.action === 'connect') {
    if (!account.providerId || account.status !== 'connected') {
      return NextResponse.json({ error: 'Hubungkan nomor ini lewat SendWia dulu, baru scan QR untuk balasannya.' }, { status: 400 })
    }
    // A logout the worker has not handled yet must still happen first.
    const linkCommand = account.linkCommand === 'logout' || account.linkCommand === 'relink' ? 'relink' : 'connect'
    updateWaAccount(db, id, { linkCommand, linkStatus: 'connecting', linkQr: null, linkError: null })
  } else {
    // Off at once, so the next reply already takes the official route.
    updateWaAccount(db, id, { linkCommand: 'logout', linkStatus: 'off', linkQr: null, linkError: null })
  }
  return NextResponse.json(await accountView(getWaAccount(db, id)!))
}
