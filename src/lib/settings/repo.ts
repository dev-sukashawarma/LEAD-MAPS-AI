import { z } from 'zod'
import type { Db } from '@/lib/db/client'
import { settings } from '@/lib/db/schema'

export type Settings = {
  productInfo: string
  /** Owner's direction for the AI: goal of the chat, tone, what to say or avoid. */
  aiInstructions: string
  dailyCap: number
  minDelaySec: number
  maxDelaySec: number
  startHour: number
  endHour: number
  /** AI answers lead replies on its own; off means every reply waits for a person. */
  aiAutoReply: boolean
  /** Once a lead responds well (interested, wants the product), the AI hands the chat to a person to close. */
  aiHandoffOnInterest: boolean
  /** AI replies per chat before it hands the chat to a person. */
  maxAiReplies: number
  /** Seconds to wait after the lead's last message, so a burst of messages gets one reply. */
  replyDelaySec: number
  globalPause: boolean
  pauseReason: string | null
  nextAllowedAt: number | null
  /** Linked WhatsApp device, written by the worker and read by the Inbox. */
  waLinkStatus: WaLinkStatus
  waLinkQr: string | null
  waLinkPhone: string | null
  waLinkError: string | null
  /** Request from the web app for the worker: connect or log out the linked device. */
  waLinkCommand: 'connect' | 'logout' | null
  /** Telegram chat that receives conversation monitoring, paired with telegramLinkCode. */
  telegramChatId: number | null
  telegramChatName: string | null
  /** One-time code the owner sends to the bot to pair their chat; null when not pairing. */
  telegramLinkCode: string | null
  telegramBotUsername: string | null
  /** Next Telegram update to read, so each bot message is handled once. */
  telegramUpdateOffset: number
  /** Last message id forwarded to Telegram; null until a chat is paired. */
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

export type WaLinkStatus = 'disconnected' | 'connecting' | 'qr' | 'connected'

export const DEFAULT_SETTINGS: Settings = {
  productInfo: '',
  aiInstructions: '',
  // Linked (unofficial) WhatsApp accounts get banned for volume; start low.
  dailyCap: 20,
  minDelaySec: 30,
  maxDelaySec: 90,
  startHour: 9,
  endHour: 17,
  aiAutoReply: true,
  aiHandoffOnInterest: true,
  maxAiReplies: 10,
  replyDelaySec: 5,
  globalPause: false,
  pauseReason: null,
  nextAllowedAt: null,
  waLinkStatus: 'disconnected',
  waLinkQr: null,
  waLinkPhone: null,
  waLinkError: null,
  waLinkCommand: null,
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
    aiAutoReply: z.boolean(),
    aiHandoffOnInterest: z.boolean(),
    maxAiReplies: z.number().int().min(1).max(50),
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