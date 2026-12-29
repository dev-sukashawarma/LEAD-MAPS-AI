import { openSecret } from '@/lib/ai/config'
import { CHATGERCEP_KEY, chatgercepUrl } from '@/lib/chatgercep/client'
import { connectChatgercep, disconnectChatgercep } from '@/lib/chatgercep/connection'
import type { Db } from '@/lib/db/client'
import { SENDWIA_KEY } from '@/lib/sendwia/config'
import { connectSendwia, disconnectSendwia } from '@/lib/sendwia/connection'
import { serverKeys } from '@/lib/sendwia/server-keys'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { MAIN_WORKSPACE } from '@/lib/workspaces'

const RETRY_MS = 60_000
const text = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Connects a workspace with the keys the server has for it, and again whenever they change there. */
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

  /** The server says ChatGercep answers here, but it is not connected: an opener now would get paid answers from the AI here. */
  get holdOpeners(): boolean {
    const keys = serverKeys(this.workspace, this.env)
    return keys.problem !== null || (keys.chatgercep !== null && getSettings(this.db).chatgercep === null)
  }

  /** What differs from the server's keys right now. */
  private due(): (() => Promise<void>)[] {
    const keys = serverKeys(this.workspace, this.env)
    const saved = getSettings(this.db)
    const steps: (() => Promise<void>)[] = []
    if (keys.problem) return [async () => void updateSettings(this.db, { sendwiaLastError: keys.problem })]
    // Taken out of BUSINESS_KEYS: the business stops sending.
    if (this.workspace !== MAIN_WORKSPACE && !keys.sendwia) return saved.whatsappFromServer ? [() => this.release()] : []
    if (keys.sendwia && openSecret(saved.sendwiaApiKeyEnc) !== keys.sendwia) steps.push(() => this.sendwia(keys.sendwia!))
    if (keys.chatgercep) {
      const same = saved.chatgercep !== null && openSecret(saved.chatgercep.keyEnc) === keys.chatgercep && saved.chatgercep.url === chatgercepUrl(keys.chatgercepUrl) && (keys.number === null || saved.chatgercep.wa === keys.number)
      if (!same) steps.push(() => this.chatgercep(keys.chatgercep!, keys.chatgercepUrl, keys.number))
    } else if (keys.sendwia && saved.chatgercep) {
      steps.push(async () => disconnectChatgercep(this.db))
    }
    return steps
  }

  /** Separate from sync() so it can be awaited. One key failing does not keep the other from connecting. */
  async run(steps = this.due()): Promise<void> {
    for (const step of steps) await step()
  }

  private async release(): Promise<void> {
    await disconnectSendwia(this.db)
    disconnectChatgercep(this.db)
    updateSettings(this.db, { whatsappFromServer: false })
    console.log(`[${this.workspace}] WhatsApp keys were taken off the server: disconnected`)
  }

  private async sendwia(key: string): Promise<void> {
    try {
      if (!SENDWIA_KEY.test(key)) throw new Error(`${this.workspace === MAIN_WORKSPACE ? 'SENDWIA_API_KEY' : 'Kunci swk_ di BUSINESS_KEYS'} di server bukan API key SendWia`)
      await connectSendwia(this.db, key, this.workspace)
      if (this.workspace !== MAIN_WORKSPACE) updateSettings(this.db, { whatsappFromServer: true })
      console.log(`[${this.workspace}] SendWia connected with the server's key`)
    } catch (err) {
      console.error(`[${this.workspace}] Connecting SendWia with the server's key failed:`, text(err))
      updateSettings(this.db, { sendwiaLastError: text(err) })
    }
  }

  private async chatgercep(key: string, address: string, number: string | null): Promise<void> {
    try {
      const url = chatgercepUrl(address)
      if (!url) throw new Error('CHATGERCEP_URL di server harus diawali https://')
      if (!CHATGERCEP_KEY.test(key)) throw new Error(`${this.workspace === MAIN_WORKSPACE ? 'CHATGERCEP_KEY' : 'Kunci cgk_ di BUSINESS_KEYS'} di server bukan kunci ChatGercep`)
      await connectChatgercep(this.db, url, key, number)
      console.log(`[${this.workspace}] ChatGercep connected with the server's key`)
    } catch (err) {
      console.error(`[${this.workspace}] Connecting ChatGercep with the server's key failed:`, text(err))
      // An old key, or another number's, answers nobody here: openers wait (holdOpeners).
      updateSettings(this.db, { chatgercep: null, chatgercepLastError: text(err) })
    }
  }
}
