import { rmSync } from 'node:fs'
import type { Db } from '@/lib/db/client'
import { accountName, getWaAccount, listWaAccounts, sessionPath, updateWaAccount } from '@/lib/wa-accounts/repo'
import type { WhatsAppClient } from '@/lib/whatsapp/client'
import { LinkedWhatsApp } from '@/worker/linked-whatsapp'

// Worker-only: owns one Baileys socket per linked number.

/**
 * All WhatsApp numbers linked by QR, as one client: each message goes out from the number its
 * chat is on, or from the first connected number when it has none. Template messages and chats
 * without a linked number fall back to the Cloud API when that is configured.
 */
export class WhatsAppAccounts implements WhatsAppClient {
  private readonly linked = new Map<number, LinkedWhatsApp>()

  constructor(
    private readonly db: Db,
    private readonly cloud?: WhatsAppClient,
    /** First login folder of this workspace; other numbers get folders next to it. */
    private readonly sessionBase?: string,
  ) {}

  /** Starts sockets for new numbers, applies connect/logout requests and drops removed numbers. */
  async sync(): Promise<void> {
    const rows = listWaAccounts(this.db)
    for (const row of rows) {
      if (this.linked.has(row.id)) continue
      const account = new LinkedWhatsApp(this.db, sessionPath(row, this.sessionBase), row.id)
      this.linked.set(row.id, account)
      if (account.hasSession()) {
        await account.start().catch((err) => console.error(`Linked WhatsApp ${row.id} start failed:`, err))
      } else if (row.command !== 'connect') {
        updateWaAccount(this.db, row.id, { status: 'disconnected', qr: null, phone: null })
      }
    }
    for (const [id, account] of this.linked) {
      if (rows.some((r) => r.id === id)) {
        await account.handleCommands()
        continue
      }
      // Removed on the WhatsApp AI page: log the phone out and forget the session.
      this.linked.delete(id)
      await account.logout().catch(() => {})
      rmSync(account.authDir, { recursive: true, force: true })
    }
  }

  connectedIds(): number[] {
    return [...this.linked.entries()].filter(([, a]) => a.isConnected()).map(([id]) => id).sort((a, b) => a - b)
  }

  isConnected(): boolean {
    return this.connectedIds().length > 0
  }

  /** The number to send from. A chat on a number that is offline waits rather than switching numbers. */
  private pick(from?: number | null): WhatsAppClient {
    if (from != null && this.linked.has(from)) {
      const account = this.linked.get(from)!
      if (account.isConnected()) return account
      const row = getWaAccount(this.db, from)
      throw new Error(`Nomor WhatsApp ${row ? accountName(row) : from} sedang tidak terhubung`)
    }
    const first = this.connectedIds()[0]
    if (first !== undefined) return this.linked.get(first)!
    if (this.cloud) return this.cloud
    throw new Error('Belum ada nomor WhatsApp yang terhubung')
  }

  sendText(to: string, body: string, from?: number | null): Promise<{ messageId: string }> {
    return this.pick(from).sendText(to, body)
  }

  sendImage(to: string, image: Buffer | string, caption?: string, from?: number | null): Promise<{ messageId: string }> {
    const client = this.pick(from)
    if (client.sendImage) {
      return client.sendImage(to, image, caption, from)
    }
    throw new Error('Pengiriman gambar belum didukung pada koneksi ini')
  }

  async sendTyping(to: string, from?: number | null): Promise<void> {
    try {
      await this.pick(from).sendTyping?.(to)
    } catch {
      // Typing is a courtesy; sending reports the real problem.
    }
  }

  sendTemplate(to: string, template: { name: string; lang: string; params: string[] }): Promise<{ messageId: string }> {
    if (!this.cloud) throw new Error('Template hanya untuk WhatsApp Cloud API; nomor tertaut mengirim teks biasa')
    return this.cloud.sendTemplate(to, template)
  }
}
