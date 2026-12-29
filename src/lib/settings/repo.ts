import { z } from 'zod'
import type { Db } from '@/lib/db/client'
import { settings } from '@/lib/db/schema'

export type Settings = {
  productInfo: string
  /** What the owner last wanted to offer, for keyword suggestions. */
  searchGoal: string
  /** Owner's direction for the AI: goal of the chat, tone, what to say or avoid. */
  aiInstructions: string
  dailyCap: number
  minDelaySec: number
  maxDelaySec: number
  startHour: number
  endHour: number
  /** Send first messages at any hour, ignoring startHour/endHour. */
  sendAnytime: boolean
  /** WhatsApp openers have no daily cap; only the delay between messages paces them. */
  unlimitedDaily: boolean
  /** AI answers lead replies on its own; off means every reply waits for a person. */
  aiAutoReply: boolean
  /** Master switch: the AI sends nothing at all (openers, emails, replies) until switched back on. */
  aiStopped: boolean
  /** Once a lead responds well (interested, wants the product), the AI hands the chat to a person to close. */
  aiHandoffOnInterest: boolean
  /** AI replies per chat before it hands the chat to a person. */
  maxAiReplies: number
  /** Send a long AI reply as several short messages; Meta charges each one, so off by default. */
  splitReplies: boolean
  /** Seconds to wait after the lead's last message, so a burst of messages gets one reply. */
  replyDelaySec: number
  globalPause: boolean
  pauseReason: string | null
  nextAllowedAt: number | null
  /** Chat paired before several Telegram recipients existed; moved to telegram_recipients on first read. */
  telegramChatId: number | null
  telegramChatName: string | null
  /** One-time code the owner sends to the bot to pair their chat; null when not pairing. */
  telegramLinkCode: string | null
  telegramBotUsername: string | null
  /** Next Telegram update to read, so each bot message is handled once. */
  telegramUpdateOffset: number
  /** Last message id forwarded to Telegram; null until a recipient is paired. */
  telegramCursor: number | null
  /** Same, for email messages. */
  telegramEmailCursor: number | null
  /** Owner's own WhatsApp number for "perlu dibalas" alerts; null = Telegram only. */
  ownerAlertPhone: string | null
  /** Chats already alerted, as "wa:<id>" / "email:<id>" → id of the lead message alerted. */
  humanAlerts: Record<string, number>
  /** First emails per 24 hours, and the random wait between two of them. */
  emailDailyCap: number
  emailMinDelaySec: number
  emailMaxDelaySec: number
  emailPaused: boolean
  emailNextAllowedAt: number | null
  /** IMAP position: replies are read from the message after this UID in this mailbox version. */
  emailImapUid: number | null
  emailImapUidValidity: string | null
  /** Mailbox connected from the Email AI page; the password is encrypted. */
  emailAccount: StoredEmailAccount | null
  /** Written by the worker for the Email AI page. */
  emailLastCheckAt: number | null
  emailLastError: string | null
  /** The customer's own AI: provider preset, model, and (custom only) endpoint. */
  aiProvider: string | null
  aiBaseUrl: string | null
  aiModel: string | null
  /** encryptSecret() output of the AI API key; never sent to the browser. */
  aiApiKeyEnc: string | null
  /** encryptSecret() output of the Google Places API key; never sent to the browser. */
  googlePlacesApiKeyEnc: string | null
  /** encryptSecret() output of the SendWia API key (official WhatsApp); never sent to the browser. */
  sendwiaApiKeyEnc: string | null
  /** Webhook registered at SendWia for this workspace; null where the app has no public address. */
  sendwiaWebhook: { id: string; url: string; secretEnc: string } | null
  /** Incoming messages up to this time (ms) have been read from SendWia. */
  sendwiaInboundSince: number | null
  /** Written by the worker for the "Kelola nomor" panel. */
  sendwiaLastError: string | null
  /** The keys below came from BUSINESS_KEYS on the server, so they go when this business is taken out there. */
  whatsappFromServer: boolean
  /** ChatGercep, which answers the leads of one of our numbers; `wa` is that number in digits, keyEnc encryptSecret() output. */
  chatgercep: { url: string; keyEnc: string; wa: string; label: string } | null
  /** Why openers of that number wait, for the "Kelola nomor" panel. */
  chatgercepLastError: string | null
}

/** Sealed keys stay on the server: GET /api/settings drops them. */
export const SECRET_SETTING_KEYS = ['aiApiKeyEnc', 'googlePlacesApiKeyEnc', 'sendwiaApiKeyEnc', 'sendwiaWebhook', 'chatgercep'] as const

export function publicSettings(s: Settings): Omit<Settings, (typeof SECRET_SETTING_KEYS)[number]> {
  const { aiApiKeyEnc: _a, googlePlacesApiKeyEnc: _g, sendwiaApiKeyEnc: _s, sendwiaWebhook: _w, chatgercep: _c, ...rest } = s
  return rest
}

export type StoredEmailAccount = {
  address: string
  fromName: string | null
  smtpHost: string
  smtpPort: number
  imapHost: string
  imapPort: number
  /** Login name; usually the address itself. */
  user: string
  /** encryptSecret() output, never the plain password; empty for Google accounts. */
  passwordEnc: string
  /** "google": connected with Login dengan Google (XOAUTH2) instead of a password. */
  authType?: 'password' | 'google'
  /** Encrypted Google refresh token, for Google accounts. */
  refreshTokenEnc?: string
}

export const DEFAULT_SETTINGS: Settings = {
  productInfo: '',
  aiInstructions: '',
  searchGoal: '',
  // A new official number may reach 250 people a day; reports and blocks lower that, so start low.
  dailyCap: 20,
  minDelaySec: 30,
  maxDelaySec: 90,
  startHour: 9,
  endHour: 17,
  sendAnytime: false,
  unlimitedDaily: false,
  aiAutoReply: true,
  aiStopped: false,
  aiHandoffOnInterest: false,
  maxAiReplies: 10,
  splitReplies: false,
  replyDelaySec: 5,
  globalPause: false,
  pauseReason: null,
  nextAllowedAt: null,
  telegramChatId: null,
  telegramChatName: null,
  telegramLinkCode: null,
  telegramBotUsername: null,
  telegramUpdateOffset: 0,
  telegramCursor: null,
  telegramEmailCursor: null,
  ownerAlertPhone: null,
  humanAlerts: {},
  // Cold email from a fresh mailbox: few per day, well spread out.
  emailDailyCap: 30,
  emailMinDelaySec: 60,
  emailMaxDelaySec: 180,
  emailPaused: false,
  emailNextAllowedAt: null,
  emailAccount: null,
  emailImapUid: null,
  emailImapUidValidity: null,
  emailLastCheckAt: null,
  emailLastError: null,
  aiProvider: null,
  aiBaseUrl: null,
  aiModel: null,
  aiApiKeyEnc: null,
  googlePlacesApiKeyEnc: null,
  sendwiaApiKeyEnc: null,
  sendwiaWebhook: null,
  sendwiaInboundSince: null,
  sendwiaLastError: null,
  whatsappFromServer: false,
  chatgercep: null,
  chatgercepLastError: null,
}

export const settingsPatchSchema = z
  .object({
    productInfo: z.string().max(10_000),
    aiInstructions: z.string().max(5_000),
    dailyCap: z.number().int().min(1).max(1000),
    minDelaySec: z.number().int().min(5).max(3600),
    maxDelaySec: z.number().int().min(5).max(3600),
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(1).max(24),
    sendAnytime: z.boolean(),
    unlimitedDaily: z.boolean(),
    aiAutoReply: z.boolean(),
    aiStopped: z.boolean(),
    aiHandoffOnInterest: z.boolean(),
    maxAiReplies: z.number().int().min(1).max(50),
    splitReplies: z.boolean(),
    replyDelaySec: z.number().int().min(3).max(600),
    emailDailyCap: z.number().int().min(1).max(1000),
    emailMinDelaySec: z.number().int().min(10).max(3600),
    emailMaxDelaySec: z.number().int().min(10).max(3600),
    ownerAlertPhone: z.string().trim().max(40).nullable(),
  })
  .partial()
  .strict()

/** Cross-field rules for a settings update, checked against the values it leaves unchanged. */
export function settingsConflict(merged: Settings): string | null {
  if (merged.minDelaySec > merged.maxDelaySec) return 'Jeda minimum tidak boleh lebih besar dari jeda maksimum.'
  if (merged.emailMinDelaySec > merged.emailMaxDelaySec) return 'Jeda minimum email tidak boleh lebih besar dari jeda maksimum.'
  if (merged.startHour >= merged.endHour) return 'Jam mulai harus lebih awal dari jam selesai.'
  return null
}

export function getSettings(db: Db): Settings {
  const stored: Record<string, unknown> = {}
  for (const row of db.select().from(settings).all()) {
    if (row.key in DEFAULT_SETTINGS) stored[row.key] = row.value
  }
  return { ...DEFAULT_SETTINGS, ...stored } as Settings
}

export function updateSettings(db: Db, patch: Partial<Settings>): Settings {
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in DEFAULT_SETTINGS) || value === undefined) continue
    db.insert(settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } })
      .run()
  }
  return getSettings(db)
}