import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import type { Db } from '@/lib/db/client'
import { imageMimeType, MAX_IMAGE_BYTES, uploadedFilePath } from '@/lib/media/store'
import { accountName, connectedAccounts, getWaAccount } from '@/lib/wa-accounts/repo'
import type { SendOptions, WhatsAppClient } from '@/lib/whatsapp/client'
import type { SendwiaApi } from './api'

const digits = (phone: string) => phone.replace(/\D/g, '')

/** Photos WhatsApp accepts from the official API; WebP and GIF are refused by Meta. */
export const WHATSAPP_IMAGE_TYPES = ['image/jpeg', 'image/png']

/** This workspace's official numbers as one client: each message goes out from the number its chat is on. */
export class SendwiaWhatsApp implements WhatsAppClient {
  /** Public URLs of photos already uploaded, so a promo photo is uploaded once and not per lead. */
  private readonly uploaded = new Map<string, string>()

  constructor(
    private readonly db: Db,
    private readonly api: SendwiaApi,
  ) {}

  /** SendWia id of the sending number. A chat on a number that is offline waits rather than switching numbers. */
  private sender(from?: number | null): string {
    if (from != null) {
      const row = getWaAccount(this.db, from)
      if (row?.status === 'connected' && row.providerId) return row.providerId
      throw new Error(`Nomor WhatsApp ${row ? accountName(row) : from} sedang tidak terhubung`)
    }
    const first = connectedAccounts(this.db)[0]
    if (!first?.providerId) throw new Error('Belum ada nomor WhatsApp yang terhubung')
    return first.providerId
  }

  async sendTemplate(to: string, template: { id: number; params: string[] }, from?: number | null, options?: SendOptions) {
    return this.api.send(
      {
        from: this.sender(from),
        to: digits(to),
        type: 'template',
        template_id: template.id,
        ...(template.params.length > 0
          ? { components: [{ type: 'body', parameters: template.params.map((text) => ({ type: 'text', text })) }] }
          : {}),
      },
      options?.idempotencyKey,
    )
  }

  async sendText(to: string, body: string, from?: number | null, options?: SendOptions) {
    return this.api.send({ from: this.sender(from), to: digits(to), type: 'text', text: { body } }, options?.idempotencyKey)
  }

  async sendImage(to: string, image: string, caption?: string, from?: number | null, options?: SendOptions) {
    const sender = this.sender(from)
    const link = await this.publicUrl(image)
    return this.api.send(
      { from: sender, to: digits(to), type: 'image', image: { link, ...(caption ? { caption } : {}) } },
      options?.idempotencyKey,
    )
  }

  /** WhatsApp fetches photos from the internet, so files on this machine are uploaded to SendWia first. */
  private async publicUrl(image: string): Promise<string> {
    if (/^https?:\/\//.test(image)) return image
    const file = uploadedFilePath(image)
    if (!existsSync(file)) throw new Error(`File gambar tidak ditemukan: ${path.basename(file)}`)
    const key = `${file}:${statSync(file).mtimeMs}`
    const known = this.uploaded.get(key)
    if (known) return known
    const data = readFileSync(file)
    const type = imageMimeType(data)
    if (!type || !WHATSAPP_IMAGE_TYPES.includes(type)) throw new Error('WhatsApp hanya menerima foto JPG atau PNG')
    if (data.length > MAX_IMAGE_BYTES) throw new Error('Foto melebihi batas WhatsApp (5 MB)')
    const url = await this.api.uploadMedia(new Blob([new Uint8Array(data)], { type }), path.basename(file))
    this.uploaded.set(key, url)
    return url
  }
}
