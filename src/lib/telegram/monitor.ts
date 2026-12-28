import { asc, eq, gt, max } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { conversations, emailMessages, emailThreads, leads, messages, type Message } from '@/lib/db/schema'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import type { TelegramClient, TelegramUpdate } from './client'
import { addTelegramRecipient, listTelegramRecipients, removeTelegramRecipient } from './recipients'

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
 * Reads messages sent to the bot: adds the chat that sends the code from Settings (as
 * "/start CODE", "/start@bot CODE" in a group, or the bare code) as a recipient, removes a
 * recipient on /stop, and turns everyone else away.
 *
 * One bot serves every workspace, so its messages are read once (the position is kept in
 * the first, main workspace) and each one goes to the workspace whose invite code or
 * recipient it concerns.
 */
export async function processTelegramUpdates(workspaces: Db | Db[], tg: TelegramClient, appUrl?: string): Promise<void> {
  const dbs = Array.isArray(workspaces) ? workspaces : [workspaces]
  const main = dbs[0]
  const settings = getSettings(main)
  if (!settings.telegramBotUsername) {
    const me = await tg.getMe()
    for (const db of dbs) updateSettings(db, { telegramBotUsername: me.username })
  }

  const updates = await tg.getUpdates(settings.telegramUpdateOffset)
  for (const update of updates) {
    updateSettings(main, { telegramUpdateOffset: update.update_id + 1 })
    const msg = update.message
    if (!msg?.text) continue
    const text = msg.text.trim()
    const code = text.replace(/^\/start(?:@\w+)?\s*/, '').trim()
    const command = text.replace(/@\w+$/, '')
    const invited = dbs.find((db) => {
      const { telegramLinkCode } = getSettings(db)
      return telegramLinkCode && code === telegramLinkCode
    })
    const memberOf = dbs.filter((db) => listTelegramRecipients(db).some((r) => r.chatId === msg.chat.id))

    if (invited) {
      const first = listTelegramRecipients(invited).length === 0
      addTelegramRecipient(invited, msg.chat.id, chatName(msg.chat))
      updateSettings(invited, {
        telegramLinkCode: null,
        // The first recipient starts from new activity, not the whole history.
        ...(first ? { telegramCursor: lastMessageId(invited), telegramEmailCursor: lastEmailMessageId(invited) } : {}),
      })
      await tg.sendMessage(
        msg.chat.id,
        '✅ <b>Terhubung ke LeadMap-AI.</b>\nNotifikasi chat AI dengan lead akan muncul di sini. Kirim /stop untuk berhenti.',
      )
    } else if (memberOf.length > 0 && command === '/stop') {
      for (const db of memberOf) removeTelegramRecipient(db, { chatId: msg.chat.id })
      await tg.sendMessage(msg.chat.id, 'Notifikasi dimatikan untuk chat ini. Hubungkan lagi lewat halaman Pengaturan LeadMap-AI.')
    } else if (memberOf.length > 0) {
      if (!command.startsWith('/start')) {
        await tg.sendMessage(msg.chat.id, 'Bot ini hanya untuk memantau. Balas chat lead lewat menu WhatsApp AI atau Email AI di LeadMap-AI. Kirim /stop untuk berhenti.')
      }
    } else {
      const settingsPage = appUrl ? `<a href="${escapeHtml(appUrl)}/settings">Pengaturan</a>` : 'Pengaturan'
      await tg.sendMessage(
        msg.chat.id,
        [
          '🔒 Bot ini privat, chat ini belum terhubung.',
          '',
          'Minta admin LeadMap-AI membuat link undangan:',
          `${settingsPage} → Pemantauan Telegram → <b>Tambah penerima</b>, lalu buka link itu dan tekan Start.`,
        ].join('\n'),
      )
    }
  }
}

/** Sends one message to several chats; a chat that blocked the bot does not stop the rest. */
async function sendToAll(tg: TelegramClient, chatIds: number[], html: string): Promise<void> {
  for (const chatId of chatIds) {
    await tg.sendMessage(chatId, html).catch((err) => console.error(`Telegram send to ${chatId} failed:`, err))
  }
}

type Forwardable = {
  id: number
  direction: 'in' | 'out'
  author: Message['author']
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
          : `🤖 <b>${m.author === 'chatgercep' ? 'ChatGercep' : 'AI'} → ${who}</b>`
  const body = m.body.length > MAX_BODY ? `${m.body.slice(0, MAX_BODY)}…` : m.body
  const lines = [header, escapeHtml(body)]
  if (m.needsHuman) {
    lines.push(`\n⚠️ <b>Perlu dibalas manusia</b>${appUrl ? ` · <a href="${escapeHtml(appUrl)}/inbox">Buka WhatsApp AI</a>` : ''}`)
  }
  return lines.join('\n')
}

/** Sends new chat messages (lead, AI and manual) to the paired Telegram chat, oldest first. */
export async function forwardToTelegram(db: Db, tg: TelegramClient, appUrl?: string): Promise<number> {
  const { telegramCursor } = getSettings(db)
  const chatIds = listTelegramRecipients(db).filter((r) => r.scope === 'all').map((r) => r.chatId)
  if (chatIds.length === 0 || telegramCursor == null) {
    // Nobody wants every message: keep the cursor at the end so a new recipient starts fresh.
    const last = lastMessageId(db)
    if (telegramCursor !== last) updateSettings(db, { telegramCursor: last })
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
    await sendToAll(tg, chatIds, formatForTelegram(row, appUrl))
    updateSettings(db, { telegramCursor: row.id })
  }
  return rows.length
}

function lastEmailMessageId(db: Db): number {
  return db.select({ id: max(emailMessages.id) }).from(emailMessages).get()?.id ?? 0
}

/** Same as forwardToTelegram, for Email AI threads (📧 lead email, ✉️ our email). */
export async function forwardEmailsToTelegram(db: Db, tg: TelegramClient, appUrl?: string): Promise<number> {
  const { telegramEmailCursor } = getSettings(db)
  const chatIds = listTelegramRecipients(db).filter((r) => r.scope === 'all').map((r) => r.chatId)
  if (chatIds.length === 0 || telegramEmailCursor == null) {
    const last = lastEmailMessageId(db)
    if (telegramEmailCursor !== last) updateSettings(db, { telegramEmailCursor: last })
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
    await sendToAll(tg, chatIds, lines.join('\n'))
    updateSettings(db, { telegramEmailCursor: row.id })
  }
  return rows.length
}
