import { randomInt } from 'node:crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import type { Db } from '@/lib/db/client'
import { getSettings, updateSettings } from '@/lib/settings/repo'

function status(db: Db) {
  const s = getSettings(db)
  return {
    configured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
    botUsername: s.telegramBotUsername,
    linked: s.telegramChatId != null,
    chatName: s.telegramChatName,
    linkCode: s.telegramLinkCode,
  }
}

export function GET() {
  return NextResponse.json(status(getDb()))
}

const actionSchema = z.object({ action: z.enum(['link', 'unlink']) })

export async function POST(req: Request) {
  const parsed = actionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Aksi tidak valid' }, { status: 400 })
  const db = getDb()
  if (parsed.data.action === 'link') {
    // A fresh one-time code; the worker pairs the chat that sends it to the bot.
    updateSettings(db, { telegramLinkCode: String(randomInt(100_000, 1_000_000)) })
  } else {
    updateSettings(db, { telegramChatId: null, telegramChatName: null, telegramLinkCode: null, telegramCursor: null })
  }
  return NextResponse.json(status(db))
}
