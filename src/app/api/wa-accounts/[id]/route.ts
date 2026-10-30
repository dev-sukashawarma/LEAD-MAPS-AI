import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { deleteWaAccount, getWaAccount, listWaAccounts, updateWaAccount } from '@/lib/wa-accounts/repo'
import { accountView } from '@/lib/wa-accounts/view'

type Params = { params: Promise<{ id: string }> }

const actionSchema = z.object({
  action: z.enum(['connect', 'logout', 'pairing_code']),
  phone: z.string().optional(),
})
const labelSchema = z.object({ label: z.string().trim().max(40).nullable() })

/** The worker owns the sockets; the web app only leaves it a command. */
export async function POST(req: Request, { params }: Params) {
  const id = Number((await params).id)
  const parsed = actionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Aksi tidak valid' }, { status: 400 })
  const db = await getDb()
  if (!getWaAccount(db, id)) return NextResponse.json({ error: 'Nomor tidak ditemukan' }, { status: 404 })

  if (parsed.data.action === 'pairing_code') {
    let cleanPhone = (parsed.data.phone ?? '').replace(/\D/g, '')
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '62' + cleanPhone.slice(1)
    }
    if (cleanPhone.length < 9) {
      return NextResponse.json(
        { error: 'Nomor WhatsApp tidak valid. Masukkan nomor lengkap (contoh: 08123456789 atau 628123456789)' },
        { status: 400 },
      )
    }
    updateWaAccount(db, id, {
      command: 'pairing_code',
      pairingPhone: cleanPhone,
      status: 'connecting',
      error: null,
    })
    return NextResponse.json(await accountView(getWaAccount(db, id)!))
  }

  updateWaAccount(db, id, {
    command: parsed.data.action,
    ...(parsed.data.action === 'connect'
      ? { status: 'connecting' as const, pairingCode: null, pairingPhone: null, error: null }
      : { pairingCode: null, pairingPhone: null }),
  })
  return NextResponse.json(await accountView(getWaAccount(db, id)!))
}

/** Renames a number ("CS 1"). */
export async function PATCH(req: Request, { params }: Params) {
  const id = Number((await params).id)
  const parsed = labelSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Nama nomor maksimal 40 karakter' }, { status: 400 })
  const db = await getDb()
  if (!getWaAccount(db, id)) return NextResponse.json({ error: 'Nomor tidak ditemukan' }, { status: 404 })
  updateWaAccount(db, id, { label: parsed.data.label || null })
  return NextResponse.json(await accountView(getWaAccount(db, id)!))
}

/** Removes a number; the worker logs it out. The last number stays so there is always one to scan. */
export async function DELETE(_req: Request, { params }: Params) {
  const id = Number((await params).id)
  const db = await getDb()
  if (listWaAccounts(db).length <= 1) {
    return NextResponse.json({ error: 'Nomor terakhir tidak bisa dihapus. Pakai Putuskan.' }, { status: 400 })
  }
  if (!deleteWaAccount(db, id)) return NextResponse.json({ error: 'Nomor tidak ditemukan' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
