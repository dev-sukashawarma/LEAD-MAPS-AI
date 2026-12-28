import { and, desc, eq, sql } from 'drizzle-orm'
import { ALERT_TITLE } from '@/lib/alerts/title'
import { listConversations } from '@/lib/conversations/repo'
import type { Db } from '@/lib/db/client'
import { emailMessages, jobs, messages, type Conversation } from '@/lib/db/schema'
import { listEmailThreads } from '@/lib/email/repo'
import { PHOTO_NOTE } from '@/lib/inbound/photos'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import type { TelegramClient } from '@/lib/telegram/client'
import { listTelegramRecipients } from '@/lib/telegram/recipients'
import { escapeHtml } from '@/lib/telegram/monitor'
import type { WhatsAppClient } from '@/lib/whatsapp/client'

export type HumanAlert = {
  key: string
  channel: 'whatsapp' | 'email'
  leadName: string
  contact: string | null
  question: string
  reason: string
  link: string | null
  /** Which of our WhatsApp numbers, when more than one is linked. */
  via?: string | null
}

const MAX_QUESTION = 400

function reasonFor(
  mode: 'ai' | 'human',
  needsHuman: boolean,
  channel: 'whatsapp' | 'email',
  question = '',
  intent: string | null = null,
  handledBy: Conversation['handledBy'] = null,
): string {
  if (question.includes(`${PHOTO_NOTE} Bukti transfer`)) {
    return 'Lead mengirim bukti transfer. Cocokkan dengan mutasi rekening sebelum mengirim barang.'
  }
  if (mode === 'human' && needsHuman && intent === 'interested') {
    return 'Calon pembeli tertarik. AI sudah berhenti di chat ini: kirim produk dan lanjutkan sampai closing.'
  }
  if (mode === 'human') return 'Kamu sedang Ambil Alih chat ini.'
  if (handledBy === 'chatgercep') return 'ChatGercep belum menjawab pesan ini. Cek nomornya di ChatGercep, atau balas sendiri.'
  if (needsHuman) return 'AI belum punya jawabannya (tidak ada di arahan) atau lead minta bicara dengan orang.'
  return channel === 'email'
    ? 'Balasan otomatis (misalnya sedang cuti) atau AI balas otomatis dimatikan.'
    : 'Pesan otomatis/menu dari lead atau AI balas otomatis dimatikan.'
}

/** Chats where the lead waits for a person, with the lead message the alert is about. */
export function pendingHumanAlerts(db: Db, appUrl?: string, now: Date = new Date()): (HumanAlert & { messageId: number })[] {
  const out: (HumanAlert & { messageId: number })[] = []
  for (const c of listConversations(db, now)) {
    if (!c.needsReply) continue
    const last = db
      .select({ id: messages.id, body: messages.body })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, c.id),
          eq(messages.direction, 'in'),
          // ChatGercep may still answer a newer message; only the one it left waiting is worth an alert.
          c.handledBy === 'chatgercep'
            ? sql`not exists (select 1 from ${jobs} where ${jobs.status} = 'pending' and json_extract(${jobs.payload}, '$.messageId') = ${messages.id})`
            : undefined,
        ),
      )
      .orderBy(desc(messages.id))
      .get()
    if (!last) continue
    out.push({
      key: `wa:${c.id}`,
      messageId: last.id,
      channel: 'whatsapp',
      leadName: c.leadName,
      contact: c.leadPhone,
      question: last.body,
      reason: reasonFor(c.mode, c.needsHuman, 'whatsapp', last.body, c.intent, c.handledBy),
      via: c.waAccountName,
      link: appUrl ? `${appUrl}/inbox` : null,
    })
  }
  for (const t of listEmailThreads(db)) {
    if (!t.needsReply) continue
    const last = db
      .select({ id: emailMessages.id, body: emailMessages.body })
      .from(emailMessages)
      .where(and(eq(emailMessages.threadId, t.id), eq(emailMessages.direction, 'in')))
      .orderBy(desc(emailMessages.id))
      .get()
    if (!last) continue
    out.push({
      key: `email:${t.id}`,
      messageId: last.id,
      channel: 'email',
      leadName: t.leadName,
      contact: t.leadContact,
      question: last.body,
      reason: reasonFor(t.mode, t.needsHuman, 'email', last.body, t.intent),
      link: appUrl ? `${appUrl}/email` : null,
    })
  }
  return out
}

const digits = (phone: string | null | undefined) => (phone ?? '').replace(/\D/g, '')

const clip = (text: string) => (text.length > MAX_QUESTION ? `${text.slice(0, MAX_QUESTION)}…` : text)

const channelLabel = (a: HumanAlert) => (a.channel === 'email' ? 'Email' : a.via ? `WhatsApp ${a.via}` : 'WhatsApp')

export function alertText(a: HumanAlert): string {
  return [
    ALERT_TITLE,
    `${a.leadName}${a.contact ? ` (${a.contact})` : ''} · ${channelLabel(a)}`,
    `Pesan terakhir: "${clip(a.question)}"`,
    `Kenapa: ${a.reason}`,
    a.link ? `Balas di: ${a.link}` : null,
  ]
    .filter(Boolean)
    .join('\n')
}

export function alertHtml(a: HumanAlert): string {
  return [
    '🔴 <b>Perlu dibalas manusia</b>',
    `<b>${escapeHtml(a.leadName)}</b>${a.contact ? ` · ${escapeHtml(a.contact)}` : ''} · ${escapeHtml(channelLabel(a))}`,
    `Pesan terakhir: <i>${escapeHtml(clip(a.question))}</i>`,
    `Kenapa: ${escapeHtml(a.reason)}`,
    a.link ? `<a href="${escapeHtml(a.link)}">Buka dan balas</a>` : null,
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * Tells the owner, once per lead message, that a chat needs a person: on Telegram when a chat
 * is paired and on their own WhatsApp when a number is set. Resolved chats are forgotten.
 */
export async function processHumanAlerts(
  db: Db,
  deps: { wa?: WhatsAppClient; telegram?: TelegramClient; appUrl?: string },
  now: Date = new Date(),
): Promise<number> {
  const s = getSettings(db)
  // Alerts go to every Telegram recipient, also those who only want alerts.
  const telegramChats = listTelegramRecipients(db).map((r) => r.chatId)
  const toTelegram = deps.telegram && telegramChats.length > 0 ? deps.telegram : null
  const toWhatsApp = deps.wa && s.ownerAlertPhone ? deps.wa : null
  if (!toTelegram && !toWhatsApp) return 0

  const pending = pendingHumanAlerts(db, deps.appUrl, now)
  const alerted: Record<string, number> = {}
  let sent = 0
  for (const a of pending) {
    const already = s.humanAlerts[a.key]
    if (already !== undefined && already >= a.messageId) {
      alerted[a.key] = already
      continue
    }
    for (const chatId of toTelegram ? telegramChats : []) {
      await toTelegram!.sendMessage(chatId, alertHtml(a)).catch((err) => console.error(`Telegram alert to ${chatId} failed:`, err))
    }
    // When testing on your own number, that chat is the lead itself: Telegram only.
    const sameChat = a.channel === 'whatsapp' && digits(a.contact) === digits(s.ownerAlertPhone)
    if (toWhatsApp && !sameChat) {
      await toWhatsApp.sendText(s.ownerAlertPhone!, alertText(a)).catch((err) => console.error('WhatsApp alert failed:', err))
    }
    alerted[a.key] = a.messageId
    sent++
  }
  // Keep only chats still waiting, so a later handoff in the same chat alerts again.
  updateSettings(db, { humanAlerts: alerted })
  return sent
}
