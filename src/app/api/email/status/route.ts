import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { emailConfigFromEnv } from '@/lib/email/config'
import { getEmailQueueStatus } from '@/lib/email/repo'
import { getSettings } from '@/lib/settings/repo'

/** Mailbox setup, queue and last inbox check for the Email AI page. Never returns passwords. */
export function GET() {
  const db = getDb()
  const config = emailConfigFromEnv()
  const s = getSettings(db)
  return NextResponse.json({
    ...getEmailQueueStatus(db),
    configured: Boolean(config),
    from: config?.from ?? null,
    fromName: config?.fromName ?? null,
    lastCheckAt: s.emailLastCheckAt,
    lastError: s.emailLastError,
  })
}
