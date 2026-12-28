import { openSecret } from '@/lib/ai/config'
import { CHATGERCEP_KEY, chatgercepUrl } from '@/lib/chatgercep/client'
import { connectChatgercep, disconnectChatgercep } from '@/lib/chatgercep/connection'
import type { Db } from '@/lib/db/client'
import { SENDWIA_KEY } from '@/lib/sendwia/config'
import { connectSendwia } from '@/lib/sendwia/connection'
import { serverKeys } from '@/lib/sendwia/server-keys'
import { getSettings, updateSettings } from '@/lib/settings/repo'

const RETRY_MS = 60_000
const text = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Connects the main workspace with the keys set on the server, and again whenever they change there. */
export class ServerKeys {
  /** True while a key is being connected: nothing else should talk to SendWia for this workspace. */
  busy = false
  private retryAt = 0

  constructor(
    private readonly db: Db,
    private readonly workspace: string,
    private readonly env: Record<string, string | undefined> = process.env,
  ) {}

  /** Starts in the background, so SendWia being slow never holds up the other workspaces. */
  sync(now: Date = new Date()): void {
    if (this.busy || now.getTime() < this.retryAt) return
    const steps = this.due()
    if (steps.length === 0) return
    this.busy = true
    this.retryAt = now.getTime() + RETRY_MS
    this.run(steps).finally(() => (this.busy = false))
  }

  /** What differs from the server's keys right now. */
  private due(): (() => Promise<void>)[] {
    const keys = serverKeys(this.env)
    const saved = getSettings(this.db)
    const steps: (() => Promise<void>)[] = []
    if (keys.sendwia && openSecret(saved.sendwiaApiKeyEnc) !== keys.sendwia) steps.push(() => this.sendwia(keys.sendwia!))
    if (keys.chatgercep) {
      const same = saved.chatgercep !== null && openSecret(saved.chatgercep.keyEnc) === keys.chatgercep && saved.chatgercep.url === chatgercepUrl(keys.chatgercepUrl)
      if (!same) steps.push(() => this.chatgercep(keys.chatgercep!, keys.chatgercepUrl))
    } else if (keys.sendwia && saved.chatgercep) {
      steps.push(async () => disconnectChatgercep(this.db))
    }
    return steps
  }

  /** Separate from sync() so it can be awaited. One key failing does not keep the other from connecting. */
  async run(steps = this.due()): Promise<void> {
    for (const step of steps) await step()
  }

  private async sendwia(key: string): Promise<void> {
    try {
      if (!SENDWIA_KEY.test(key)) throw new Error('SENDWIA_API_KEY di server bukan API key SendWia')
      await connectSendwia(this.db, key, this.workspace)
      console.log(`[${this.workspace}] SendWia connected with the server's key`)
    } catch (err) {
      console.error(`[${this.workspace}] Connecting SendWia with the server's key failed:`, text(err))
      updateSettings(this.db, { sendwiaLastError: text(err) })
    }
  }

  private async chatgercep(key: string, address: string): Promise<void> {
    try {
      const url = chatgercepUrl(address)
      if (!url) throw new Error('CHATGERCEP_URL di server harus diawali https://')
      if (!CHATGERCEP_KEY.test(key)) throw new Error('CHATGERCEP_KEY di server bukan kunci ChatGercep')
      await connectChatgercep(this.db, url, key)
      console.log(`[${this.workspace}] ChatGercep connected with the server's key`)
    } catch (err) {
      console.error(`[${this.workspace}] Connecting ChatGercep with the server's key failed:`, text(err))
      updateSettings(this.db, { chatgercepLastError: text(err) })
    }
  }
}
