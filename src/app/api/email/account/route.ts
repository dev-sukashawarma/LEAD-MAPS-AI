import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthConfig } from '@/lib/auth/session'
import { getDb } from '@/lib/db/client'
import { connectEmailAccount, disconnectEmailAccount } from '@/lib/email/connect'
import { revokeGoogleToken } from '@/lib/email/google'
import { decryptSecret } from '@/lib/email/secret'
import { getSettings } from '@/lib/settings/repo'

const schema = z.object({
  address: z.string().trim().min(3).max(200),
  password: z.string().min(1, 'Isi password email').max(500),
  fromName: z.string().trim().max(100).nullish(),
  smtpHost: z.string().trim().max(200).nullish(),
  smtpPort: z.number().int().min(1).max(65535).nullish(),
  imapHost: z.string().trim().max(200).nullish(),
  imapPort: z.number().int().min(1).max(65535).nullish(),
})

/** Connects a mailbox: detects its servers, logs in to SMTP and IMAP, saves it encrypted. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Data email tidak valid' }, { status: 400 })
  }
  const secret = getAuthConfig()?.secret
  if (!secret) return NextResponse.json({ error: 'Login aplikasi belum dikonfigurasi' }, { status: 500 })
  const result = await connectEmailAccount((await getDb()), parsed.data, secret)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
  return NextResponse.json(result.account)
}

export async function DELETE() {
  const db = await getDb()
  const account = getSettings(db).emailAccount
  const secret = getAuthConfig()?.secret
  if (account?.authType === 'google' && account.refreshTokenEnc && secret) {
    // Tell Google the app no longer needs the mailbox; ignore failures.
    await revokeGoogleToken(decryptSecret(account.refreshTokenEnc, secret)).catch(() => {})
  }
  disconnectEmailAccount(db)
  return NextResponse.json({ ok: true })
}
