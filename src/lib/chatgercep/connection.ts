import { maskKey, openSecret, sealSecret } from '@/lib/ai/config'
import type { Db } from '@/lib/db/client'
import { encryptSecret } from '@/lib/email/secret'
import { getSettings, updateSettings, type Settings } from '@/lib/settings/repo'
import { connectedAccounts } from '@/lib/wa-accounts/repo'
import { ChatgercepError, createChatgercepApi, DEFAULT_CHATGERCEP_URL, type ChatgercepApi, type ChatgercepStatus } from './client'

/** What the "Balasan oleh ChatGercep" card shows. */
export type ChatgercepView = {
  connected: boolean
  url: string
  keyHint: string | null
  /** The WhatsApp number ChatGercep answers from, as digits. */
  wa: string | null
  label: string | null
  /** The same number among the connected SendWia numbers; null: ChatGercep would never see our leads' replies. */
  accountId: number | null
  /** Why openers wait right now: the number is not ready, the key is refused, no answer. */
  error: string | null
}

export const CHATGERCEP_KEY_UNREADABLE = 'Kunci ChatGercep yang tersimpan tidak bisa dibuka lagi karena login aplikasi berubah. Isi ulang CHATGERCEP_KEY (atau BUSINESS_KEYS) di server.'
const NOT_READY = 'Nomor ini belum siap di ChatGercep'

const digits = (phone: string | null | undefined) => (phone ?? '').replace(/\D/g, '')

/** True when ChatGercep answers the leads of this number of ours. */
export function answersFor(settings: Pick<Settings, 'chatgercep'>, phone: string | null | undefined): boolean {
  return settings.chatgercep !== null && digits(phone) === settings.chatgercep.wa
}

/** This workspace's ChatGercep, or null while none is connected. Throws when its key can no longer be read. */
export function chatgercepApi(settings: Pick<Settings, 'chatgercep'>): ChatgercepApi | null {
  if (!settings.chatgercep) return null
  const key = openSecret(settings.chatgercep.keyEnc)
  if (!key) throw new ChatgercepError('kunci_tidak_sah', CHATGERCEP_KEY_UNREADABLE)
  return createChatgercepApi({ url: settings.chatgercep.url, key })
}

export function chatgercepView(db: Db): ChatgercepView {
  const { chatgercep: saved, chatgercepLastError } = getSettings(db)
  if (!saved) return { connected: false, url: DEFAULT_CHATGERCEP_URL, keyHint: null, wa: null, label: null, accountId: null, error: chatgercepLastError }
  const key = openSecret(saved.keyEnc)
  return {
    connected: true,
    url: saved.url,
    keyHint: maskKey(key),
    wa: saved.wa,
    label: saved.label || null,
    accountId: connectedAccounts(db).find((a) => digits(a.phone) === saved.wa)?.id ?? null,
    error: key ? chatgercepLastError : CHATGERCEP_KEY_UNREADABLE,
  }
}

const problemOf = (status: ChatgercepStatus) => (status.ready ? null : (status.reason ?? NOT_READY))

/** Remembers why openers wait; written only when it changes. */
export function noteChatgercepError(db: Db, error: string | null, settings: Pick<Settings, 'chatgercepLastError'> = getSettings(db)): void {
  if (settings.chatgercepLastError !== error) updateSettings(db, { chatgercepLastError: error })
}

/**
 * Checks and saves a key. Throws with a readable message when it is refused, or belongs to another number than
 * `number`; a number that is not ready yet is only a warning.
 */
export async function connectChatgercep(db: Db, url: string, key: string, number: string | null = null, api: ChatgercepApi = createChatgercepApi({ url, key })): Promise<void> {
  const secret = sealSecret()
  if (!secret) throw new Error('Login aplikasi belum diatur, kunci tidak bisa disimpan aman.')
  const status = await api.status()
  if (!status.wa) throw new Error('Nomor pemilik kunci ini belum tertaut ke WhatsApp di ChatGercep. Tautkan dulu di sana.')
  if (number && status.wa !== number) throw new Error(`Kunci ChatGercep ini milik nomor +${status.wa}, bukan +${number}. Pakai kunci dari halaman nomor yang sama.`)
  updateSettings(db, {
    chatgercep: { url, keyEnc: encryptSecret(key, secret), wa: status.wa, label: status.label },
    chatgercepLastError: problemOf(status),
  })
}

/** Asks ChatGercep again whether the number is ready. A problem is recorded for the card, not thrown. */
export async function checkChatgercep(db: Db): Promise<void> {
  const before = getSettings(db)
  let status: ChatgercepStatus | undefined
  let problem: string | null
  try {
    status = await chatgercepApi(before)?.status()
    problem = status ? problemOf(status) : null
  } catch (err) {
    if (!(err instanceof ChatgercepError)) throw err
    problem = err.message
  }
  // Disconnected, or connected with another key, while ChatGercep was answering.
  const saved = getSettings(db).chatgercep
  if (!saved || saved.keyEnc !== before.chatgercep?.keyEnc) return
  if (status?.wa && (status.wa !== saved.wa || status.label !== saved.label)) {
    updateSettings(db, { chatgercep: { ...saved, wa: status.wa, label: status.label } })
  }
  noteChatgercepError(db, problem)
}

/** Forgets the key. Chats already handed over stay with ChatGercep; leads opened from now on are answered here. */
export function disconnectChatgercep(db: Db): void {
  updateSettings(db, { chatgercep: null, chatgercepLastError: null })
}
