import { eq } from 'drizzle-orm'
import { maskKey, openSecret, sealSecret } from '@/lib/ai/config'
import type { Db } from '@/lib/db/client'
import { waAccounts } from '@/lib/db/schema'
import { decryptSecret, encryptSecret } from '@/lib/email/secret'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import type { SendwiaApi } from './api'
import { getSendwiaApi, sendwiaApi } from './config'
import { WEBHOOK_EVENTS } from './events'
import { numberFilter, serverKeys } from './server-keys'
import { syncAccounts } from './sync'

/** What the "Kelola nomor" panel shows about the SendWia connection. */
export type ConnectionView = {
  connected: boolean
  keyHint: string | null
  /** Test keys (swk_test_...) never deliver a message. */
  testMode: boolean
  /** True: messages arrive by webhook at once. False: the worker fetches them every few seconds. */
  webhook: boolean
  /** Last problem while syncing with SendWia. */
  error: string | null
}

/** The login secret that sealed the key has changed (AUTH_SECRET, or the password when there is none). */
export const KEY_UNREADABLE = 'API key yang tersimpan tidak bisa dibuka lagi karena login aplikasi berubah. Tempel API key-nya sekali lagi.'

export function connectionView(db: Db): ConnectionView {
  const s = getSettings(db)
  const key = openSecret(s.sendwiaApiKeyEnc)
  const unreadable = !key && s.sendwiaApiKeyEnc !== null
  return {
    connected: Boolean(key),
    keyHint: maskKey(key),
    testMode: Boolean(key?.startsWith('swk_test_')),
    webhook: Boolean(key && webhookSecret(db)),
    error: key ? s.sendwiaLastError : unreadable ? KEY_UNREADABLE : s.sendwiaLastError,
  }
}

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)|\.(local|localhost|internal|test)$/i

/** The app's address when SendWia can reach it from the internet (https, not a private host); else null. */
export function publicBaseUrl(appUrl: string | undefined): string | null {
  try {
    const url = new URL(appUrl ?? '')
    return url.protocol === 'https:' && !PRIVATE_HOST.test(url.hostname) ? url.origin : null
  } catch {
    return null
  }
}

/**
 * Makes sure this workspace's address is subscribed to SendWia events: created once, and repaired when it was
 * switched off, deleted, or its secret can no longer be read. Without a public address polling takes over.
 */
async function ensureWebhook(db: Db, api: SendwiaApi, workspace: string, appUrl: string | undefined): Promise<void> {
  const base = publicBaseUrl(appUrl)
  const url = base ? `${base}/api/webhook/sendwia/${encodeURIComponent(workspace)}` : null
  const current = getSettings(db).sendwiaWebhook
  if (!current && !url) return
  if (current?.url === url && webhookSecret(db)) {
    const remote = await api.webhook(current.id)
    if (remote?.status && remote.status !== 'active') await api.activateWebhook(current.id)
    if (remote) return
  }
  if (current) {
    await api.deleteWebhook(current.id).catch((err) => console.error('SendWia: removing the old webhook failed:', err))
    updateSettings(db, { sendwiaWebhook: null })
  }
  const secret = sealSecret()
  if (!url || !secret) return
  const created = await api.createWebhook(url, WEBHOOK_EVENTS)
  if (!created?.id || !created.initial_secret) throw new Error('SendWia tidak mengembalikan secret webhook')
  updateSettings(db, { sendwiaWebhook: { id: created.id, url, secretEnc: encryptSecret(created.initial_secret, secret) } })
}

/** Refreshes numbers and the webhook. A webhook problem is reported but never blocks sending. */
export async function refreshConnection(db: Db, api: SendwiaApi, workspace: string, appUrl: string | undefined = process.env.APP_URL): Promise<number> {
  const official = await syncAccounts(db, api, numberFilter(workspace))
  try {
    await ensureWebhook(db, api, workspace, appUrl)
    updateSettings(db, { sendwiaLastError: null })
  } catch (err) {
    console.error('SendWia webhook failed:', err)
    updateSettings(db, { sendwiaLastError: `Webhook bermasalah, pesan masuk bisa terlambat: ${err instanceof Error ? err.message : String(err)}` })
  }
  return official
}

/** Checks and saves an API key, then brings in its numbers. Throws with a readable message when it is refused. */
export async function connectSendwia(
  db: Db,
  apiKey: string,
  workspace: string,
  { appUrl = process.env.APP_URL, api = sendwiaApi(apiKey), now = new Date() }: { appUrl?: string; api?: SendwiaApi; now?: Date } = {},
): Promise<void> {
  const secret = sealSecret()
  if (!secret) throw new Error('Login aplikasi belum diatur, API key tidak bisa disimpan aman.')
  await api.me()
  const official = (await api.accounts()).filter((a) => a.gateway === 'official')
  const { number } = serverKeys(workspace)
  if (number && !official.some((a) => numberFilter(workspace)(a.phone_number))) {
    throw new Error(`Nomor +${number} tidak ada di akun SendWia pemilik key ini, atau bukan nomor Official (Meta).`)
  }
  if (official.length === 0) {
    throw new Error('Akun SendWia ini belum punya nomor Official (Meta). Hubungkan nomor Official di SendWia dulu; nomor scan QR (Unofficial) tidak dipakai.')
  }
  const before = getSettings(db)
  const oldKey = openSecret(before.sendwiaApiKeyEnc)
  if (oldKey && oldKey !== apiKey) await disconnectSendwia(db)
  updateSettings(db, {
    sendwiaApiKeyEnc: encryptSecret(apiKey, secret),
    // Only messages from now on: older chats are not the AI's business.
    ...(oldKey === apiKey ? {} : { sendwiaInboundSince: api.serverTime(now) }),
  })
  await refreshConnection(db, api, workspace, appUrl)
}

/** Forgets the key. Numbers and chats stay in the app; nothing is sent until a key is saved again. */
export async function disconnectSendwia(db: Db, api: SendwiaApi | null = getSendwiaApi(db)): Promise<void> {
  const { sendwiaWebhook } = getSettings(db)
  if (api && sendwiaWebhook) {
    await api.deleteWebhook(sendwiaWebhook.id).catch((err) => console.error('SendWia: removing the webhook failed:', err))
  }
  updateSettings(db, { sendwiaApiKeyEnc: null, sendwiaWebhook: null, sendwiaInboundSince: null, sendwiaLastError: null })
  db.update(waAccounts).set({ status: 'disconnected', error: null }).where(eq(waAccounts.status, 'connected')).run()
}

export function webhookSecret(db: Db): string | null {
  const stored = getSettings(db).sendwiaWebhook
  const secret = sealSecret()
  if (!stored || !secret) return null
  try {
    return decryptSecret(stored.secretEnc, secret)
  } catch {
    return null
  }
}
