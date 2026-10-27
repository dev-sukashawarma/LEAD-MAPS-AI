import { randomInt } from 'node:crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import type { Db } from '@/lib/db/client'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { listTelegramRecipients, removeTelegramRecipient, setTelegramScope } from '@/lib/telegram/recipients'

function status(db: Db) {
  const s = getSettings(db)
  return {
    configured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
    botUsername: s.telegramBotUsername,
    linkCode: s.telegramLinkCode,
    recipients: listTelegramRecipients(db).map(({ id, name, scope }) => ({ id, name, scope })),
  }
}

export async function GET() {
  return NextResponse.json(status(await getDb()))
}

const actionSchema = z.discriminatedUnion('action', [
  /** A fresh one-time invite code; the worker adds the chat that sends it to the bot. */
  z.object({ action: z.literal('link') }),
  z.object({ action: z.literal('cancel') }),
  z.object({ action: z.literal('remove'), id: z.number().int().positive() }),
  z.object({ action: z.literal('scope'), id: z.number().int().positive(), scope: z.enum(['all', 'alerts']) }),
])

export async function POST(req: Request) {
  const parsed = actionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Aksi tidak valid' }, { status: 400 })
  const db = await getDb()
  const body = parsed.data
  if (body.action === 'link') updateSettings(db, { telegramLinkCode: String(randomInt(100_000, 1_000_000)) })
  if (body.action === 'cancel') updateSettings(db, { telegramLinkCode: null })
  if (body.action === 'remove') removeTelegramRecipient(db, { id: body.id })
  if (body.action === 'scope') setTelegramScope(db, body.id, body.scope)
  return NextResponse.json(status(db))
}
