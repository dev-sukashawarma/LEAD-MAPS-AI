import { asc, eq, gt, max } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { conversations, emailMessages, emailThreads, leads, messages } from '@/lib/db/schema'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import type { TelegramClient, TelegramUpdate } from './client'

const FORWARD_LIMIT = 20
const MAX_BODY = 3500

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function lastMessageId(db: Db): number {
  return db.select({ id: max(messages.id) }).from(messages).get()?.id ?? 0
}

function chatName(chat: NonNullable<TelegramUpdate['message']>['chat']): string {
  return chat.title ?? ([chat.first_name, chat.last_name].filter(Boolean).join(' ') || (chat.username ? `@${chat.username}` : `chat ${chat.id}`))
}

/**
 * Reads messages sent to the bot: pairs the owner's chat when it sends the code from
 * Settings (as "/start CODE" or the bare code), unpairs on /stop, and turns everyone else away.
 */
export async function processTelegramUpdates(db: Db, tg: TelegramClient, appUrl?: string): Promise<void> {
  const settings = getSettings(db)
  if (!settings.telegramBotUsername) {
    const me = await tg.getMe()
    updateSettings(db, { telegramBotUsername: me.username })
  }

  const updates = await tg.getUpdates(settings.telegramUpdateOffset)
  for (const update of updates) {
    updateSettings(db, { telegramUpdateOffset: update.update_id + 1 })
    const msg = update.message
    if (!msg?.text) continue
    const text = msg.text.trim()
    const { telegramChatId, telegramLinkCode } = getSettings(db)
    const code = text.replace(/^\/start\s*/, '').trim()

    if (telegramLinkCode && code === telegramLinkCode) {
      updateSettings(db, {
        telegramChatId: msg.chat.id,
        telegramChatName: chatName(msg.chat),
        telegramLinkCode: null,
        // Only new activity from now on, not the whole history.
        telegramCursor: lastMessageId(db),
      })
      await tg.sendMessage(
        msg.chat.id,
        '✅ <b>Terhubung ke LeadMap-AI.</b>\nSetiap pesan antara AI dan lead akan muncul di sini. Kirim /stop untuk berhenti.',
      )
    } else if (msg.chat.id === telegramChatId && text === '/stop') {
      updateSettings(db, { telegramChatId: null, telegramChatName: null, telegramCursor: null, telegramEmailCursor: null })
      await tg.sendMessage(msg.chat.id, 'Pemantauan dimatikan. Hubungkan lagi lewat halaman Pengaturan LeadMap-AI.')
    } else if (msg.chat.id === telegramChatId) {
      await tg.sendMessage(msg.chat.id, 'Bot ini hanya untuk memantau. Balas chat lead lewat menu WhatsApp AI atau Email AI di LeadMap-AI. Kirim /stop untuk berhenti.')
    } else {
      const settingsPage = appUrl ? `<a href="${escapeHtml(appUrl)}/settings">Pengaturan</a>` : 'Pengaturan'
      await tg.sendMessage(
        msg.chat.id,
        [
          '🔒 Bot ini privat, chat ini belum terhubung.',
          '',
          'Cara menghubungkan:',
          `1. Buka LeadMap-AI → ${settingsPage} → Pemantauan Telegram.`,
          '2. Klik <b>Hubungkan Telegram</b>, muncul kode 6 angka.',
          '3. Klik <b>Buka di Telegram</b>, atau kirim kode itu ke sini.',
        ].join('\n'),
      )
    }
  }
}

type Forwardable = {
  id: number
  direction: 'in' | 'out'
  author: 'lead' | 'ai' | 'human' | 'template'
  body: string
  leadName: string
  phone: string | null
  needsHuman: boolean
}

export function formatForTelegram(m: Forwardable, appUrl?: string): string {
  const who = escapeHtml(m.leadName)
  const header =
    m.direction === 'in'
      ? `💬 <b>${who}</b>${m.phone ? ` · ${escapeHtml(m.phone)}` : ''}`
      : m.author === 'human'
        ? `👤 <b>Kamu → ${who}</b>`
        : m.author === 'template'
          ? `📤 <b>Template → ${who}</b>`
          : `🤖 <b>AI → ${who}</b>`
  const body = m.body.length > MAX_BODY ? `${m.body.slice(0, MAX_BODY)}…` : m.body
  const lines = [header, escapeHtml(body)]
  if (m.needsHuman) {
    lines.push(`\n⚠️ <b>Perlu dibalas manusia</b>${appUrl ? ` · <a href="${escapeHtml(appUrl)}/inbox">Buka WhatsApp AI</a>` : ''}`)
  }
  return lines.join('\n')
}

/** Sends new chat messages (lead, AI and manual) to the paired Telegram chat, oldest first. */
export async function forwardToTelegram(db: Db, tg: TelegramClient, appUrl?: string): Promise<number> {
  const { telegramChatId, telegramCursor } = getSettings(db)
  if (telegramChatId == null) return 0
  if (telegramCursor == null) {
    updateSettings(db, { telegramCursor: lastMessageId(db) })
    return 0
  }

  const rows = db
    .select({
      id: messages.id,
      direction: messages.direction,
      author: messages.author,
      body: messages.body,
      leadName: leads.name,
      phone: leads.phoneE164,
      needsHuman: conversations.needsHuman,
    })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .innerJoin(leads, eq(conversations.leadId, leads.id))
    .where(gt(messages.id, telegramCursor))
    .orderBy(asc(messages.id))
    .limit(FORWARD_LIMIT)
    .all()

  for (const row of rows) {
    await tg.sendMessage(telegramChatId, formatForTelegram(row, appUrl))
    updateSettings(db, { telegramCursor: row.id })
  }
  return rows.length
}

function lastEmailMessageId(db: Db): number {
  return db.select({ id: max(emailMessages.id) }).from(emailMessages).get()?.id ?? 0
}

/** Same as forwardToTelegram, for Email AI threads (📧 lead email, ✉️ our email). */
export async function forwardEmailsToTelegram(db: Db, tg: TelegramClient, appUrl?: string): Promise<number> {
  const { telegramChatId, telegramEmailCursor } = getSettings(db)
  if (telegramChatId == null) return 0
  if (telegramEmailCursor == null) {
    updateSettings(db, { telegramEmailCursor: lastEmailMessageId(db) })
    return 0
  }

  const rows = db
    .select({
      id: emailMessages.id,
      direction: emailMessages.direction,
      author: emailMessages.author,
      subject: emailMessages.subject,
      body: emailMessages.body,
      autoReply: emailMessages.autoReply,
      leadName: leads.name,
      email: leads.email,
      needsHuman: emailThreads.needsHuman,
    })
    .from(emailMessages)
    .innerJoin(emailThreads, eq(emailMessages.threadId, emailThreads.id))
    .innerJoin(leads, eq(emailThreads.leadId, leads.id))
    .where(gt(emailMessages.id, telegramEmailCursor))
    .orderBy(asc(emailMessages.id))
    .limit(FORWARD_LIMIT)
    .all()

  for (const row of rows) {
    const who = escapeHtml(row.leadName)
    const header =
      row.direction === 'in'
        ? `📧 <b>${who}</b>${row.email ? ` · ${escapeHtml(row.email)}` : ''}${row.autoReply ? ' · balasan otomatis' : ''}`
        : row.author === 'human'
          ? `✉️ <b>Kamu → ${who}</b> (email)`
          : `✉️ <b>AI → ${who}</b> (email)`
    const body = row.body.length > MAX_BODY ? `${row.body.slice(0, MAX_BODY)}…` : row.body
    const lines = [header, row.subject ? `<i>${escapeHtml(row.subject)}</i>` : null, escapeHtml(body)].filter(Boolean)
    if (row.needsHuman) {
      lines.push(`\n⚠️ <b>Perlu dibalas manusia</b>${appUrl ? ` · <a href="${escapeHtml(appUrl)}/email">Buka Email AI</a>` : ''}`)
    }
    await tg.sendMessage(telegramChatId, lines.join('\n'))
    updateSettings(db, { telegramEmailCursor: row.id })
  }
  return rows.length
}
