import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { resolveEmailConfig } from '@/lib/email/config'
import { googleOAuthApp } from '@/lib/email/google'
import { getEmailQueueStatus } from '@/lib/email/repo'
import { getSettings } from '@/lib/settings/repo'

/** Mailbox, queue and last inbox check for the Email AI page. Never returns passwords. */
export async function GET() {
  const db = await getDb()
  const config = resolveEmailConfig(db)
  const s = getSettings(db)
  return NextResponse.json({
    ...getEmailQueueStatus(db),
    configured: Boolean(config),
    /** Connected from the page (can be disconnected there) or set in the server environment. */
    source: s.emailAccount ? 'app' : config ? 'env' : null,
    from: config?.from ?? null,
    fromName: config?.fromName ?? null,
    authType: s.emailAccount?.authType ?? (config ? 'password' : null),
    googleAvailable: Boolean(googleOAuthApp()),
    smtpHost: config?.smtp.host ?? null,
    imapHost: config?.imap.host ?? null,
    lastCheckAt: s.emailLastCheckAt,
    lastError: s.emailLastError,
  })
}
