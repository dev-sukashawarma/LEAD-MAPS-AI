import { eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { waAccounts } from '@/lib/db/schema'
import type { SendwiaApi } from '@/lib/sendwia/api'
import { getSendwiaApi } from '@/lib/sendwia/config'
import { KEY_UNREADABLE, refreshConnection, webhookSecret } from '@/lib/sendwia/connection'
import { numberFilter } from '@/lib/sendwia/server-keys'
import { pollInbound, pollOwnMessages, pollStatuses, syncAccounts } from '@/lib/sendwia/sync'
import { getWhatsAppClient } from '@/lib/services'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { connectedAccounts } from '@/lib/wa-accounts/repo'
import type { WhatsAppClient } from '@/lib/whatsapp/client'

const ACCOUNTS_MS = 60_000
/** How often to fetch incoming messages: often when that is the only way, rarely as a safety net for the webhook. */
const INBOUND_MS = { polling: 8_000, webhook: 120_000 }
const STATUS_MS = { polling: 60_000, webhook: 300_000 }
/** Replies typed on the phone or in the SendWia dashboard. */
const OWN_MS = { polling: 20_000, webhook: 300_000 }
/** SendWia switches a webhook off after an outage of ours; this turns it back on. */
const WEBHOOK_CHECK_MS = 30 * 60_000

/** Keeps one workspace in step with SendWia: its numbers, incoming messages and delivery results. */
export class SendwiaLink {
  private running = false
  /** A key saved while the worker runs gets its webhook from the web app; checking at once here would make two. */
  private webhookCheckAt = 0
  private failed = false
  private last = { accounts: 0, inbound: 0, own: 0, statuses: 0 }

  constructor(
    private readonly db: Db,
    private readonly workspace: string,
  ) {}

  /** The client to send with, or undefined while no number is connected. */
  client(): WhatsAppClient | undefined {
    return connectedAccounts(this.db).length > 0 ? (getWhatsAppClient(this.db) ?? undefined) : undefined
  }

  /** Starts whatever is due in the background, so a slow answer never holds up other chats. */
  sync(now: Date = new Date()): void {
    if (this.running) return
    const api = getSendwiaApi(this.db)
    if (!api) {
      this.webhookCheckAt = now.getTime() + WEBHOOK_CHECK_MS
      this.releaseNumbers()
      return
    }
    this.running = true
    this.run(api, now)
      .catch((err) => console.error(`[${this.workspace}] SendWia sync failed:`, err))
      .finally(() => (this.running = false))
  }

  /** Without a readable key nothing can be sent: the numbers must not look connected. */
  private releaseNumbers(): void {
    if (getSettings(this.db).sendwiaApiKeyEnc === null || connectedAccounts(this.db).length === 0) return
    this.db.update(waAccounts).set({ status: 'disconnected', error: KEY_UNREADABLE }).where(eq(waAccounts.status, 'connected')).run()
  }

  /** One round of everything that is due; separate from sync() so it can be awaited. */
  async run(api: SendwiaApi, now: Date): Promise<void> {
    const mode = webhookSecret(this.db) ? 'webhook' : 'polling'
    const t = now.getTime()
    const due = (kind: keyof typeof this.last, every: number) => {
      if (t - this.last[kind] < every) return false
      this.last[kind] = t
      return true
    }
    try {
      if (due('accounts', ACCOUNTS_MS)) {
        if (t >= this.webhookCheckAt) {
          // Records or clears a webhook problem itself; nothing below may overwrite that.
          await refreshConnection(this.db, api, this.workspace)
          this.webhookCheckAt = t + WEBHOOK_CHECK_MS
          this.failed = false
        } else {
          await syncAccounts(this.db, api, numberFilter(this.workspace))
        }
      }
      // Before the leads' messages, so the AI knows what a person already answered.
      // A plan without this endpoint must not keep the leads' messages from being read.
      if (due('own', OWN_MS[mode])) await pollOwnMessages(this.db, api, now).catch((err) => console.error('SendWia: reading replies sent elsewhere failed:', err))
      if (due('inbound', INBOUND_MS[mode])) await pollInbound(this.db, api, now)
      if (due('statuses', STATUS_MS[mode])) await pollStatuses(this.db, api, now)
      if (this.failed) updateSettings(this.db, { sendwiaLastError: null })
      this.failed = false
    } catch (err) {
      // The key was replaced or removed while this ran: its errors no longer matter.
      if (getSendwiaApi(this.db) !== api) return
      this.failed = true
      updateSettings(this.db, { sendwiaLastError: err instanceof Error ? err.message : String(err) })
      throw err
    }
  }
}
