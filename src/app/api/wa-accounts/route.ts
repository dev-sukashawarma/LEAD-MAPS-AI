import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { createWaAccount, listWaAccounts } from '@/lib/wa-accounts/repo'
import { accountView } from '@/lib/wa-accounts/view'

const MAX_ACCOUNTS = 10

export async function GET() {
  return NextResponse.json(await Promise.all(listWaAccounts(await getDb()).map(accountView)))
}

const schema = z.object({ label: z.string().trim().max(40).nullable().optional() })

/** Adds a number; the worker opens a socket and publishes its QR. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return NextResponse.json({ error: 'Nama nomor maksimal 40 karakter' }, { status: 400 })
  const db = await getDb()
  if (listWaAccounts(db).length >= MAX_ACCOUNTS) {
    return NextResponse.json({ error: `Maksimal ${MAX_ACCOUNTS} nomor WhatsApp` }, { status: 400 })
  }
  return NextResponse.json(await accountView(createWaAccount(db, parsed.data.label ?? null)), { status: 201 })
}
