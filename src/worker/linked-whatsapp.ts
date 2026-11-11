import { existsSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import type { ConnectionState, WASocket } from 'baileys'
import pino from 'pino'
import type { Db } from '@/lib/db/client'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import type { WaAccount } from '@/lib/db/schema'
import { getWaAccount, updateWaAccount } from '@/lib/wa-accounts/repo'
import { MAX_IMAGE_BYTES, resolveImagePath, saveImage } from '@/lib/media/store'
import { hasImage, toInboundEvents, toOwnMessageEvents, type InboundMessage } from '@/lib/wa-linked/messages'

/** How long to wait before recording a message typed on the linked phone. */
const OWN_MESSAGE_DELAY_MS = 8000
const PHOTO_DOWNLOAD_TIMEOUT_MS = 20_000
import { WaApiError, type WhatsAppClient } from '@/lib/whatsapp/client'

// Worker-only: Baileys keeps a live socket, so it must never be imported by the web app.

// Baileys (and its whatsapp-rust-bridge dependency) ship ESM only, so load them with import().
const loadBaileys = () => import('baileys')

// DisconnectReason values from Baileys.
const LOGGED_OUT = 401
const RESTART_REQUIRED = 515

const QR_TIMEOUT_MS = 3 * 60_000
const RECONNECT_MS = 5_000
const MAX_RECONNECT_MS = 2 * 60_000
/** A connection that stayed up this long counts as healthy again. */
const STABLE_MS = 5 * 60_000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Baileys = Awaited<ReturnType<typeof loadBaileys>>

/**
 * The WA Web version to announce when linking. fetchLatestBaileysVersion() reads Baileys' repo, which lags
 * behind web.whatsapp.com; the phone then refuses the link with "Couldn't link device" (seen on iPhone).
 * See https://github.com/WhiskeySockets/Baileys/issues/2679
 */
async function latestWaVersion(baileys: Baileys): Promise<[number, number, number] | null> {
  const web = await baileys.fetchLatestWaWebVersion({}).catch(() => null)
  if (web?.isLatest) return web.version
  const repo = await baileys.fetchLatestBaileysVersion().catch(() => null)
  return repo?.version ?? null
}

/**
 * One WhatsApp number linked by scanning a QR code (like WhatsApp Web).
 * Status and QR are published on its wa_accounts row so the WhatsApp AI page can show them.
 */
export class LinkedWhatsApp implements WhatsAppClient {
  private sock: WASocket | null = null
  private connected = false
  private wanted = false
  private qrSince: number | null = null
  /** Drops in a row without a stable connection in between; each one waits longer before reconnecting. */
  private drops = 0
  private openedAt: number | null = null

  constructor(
    private readonly db: Db,
    readonly authDir: string,
    readonly accountId: number,
  ) {}

  /** True only for an account that finished pairing (creds exist before the QR is scanned too). */
  hasSession(): boolean {
    const file = path.join(this.authDir, 'creds.json')
    if (!existsSync(file)) return false
    try {
      return Boolean((JSON.parse(readFileSync(file, 'utf8')) as { me?: { id?: string } }).me?.id)
    } catch {
      return false
    }
  }

  isConnected(): boolean {
    return this.connected && this.sock !== null
  }

  private publish(patch: Partial<Pick<WaAccount, 'status' | 'qr' | 'pairingCode' | 'pairingPhone' | 'phone' | 'error'>>): void {
    updateWaAccount(this.db, this.accountId, patch)
  }

  /** Applies connect/logout/pairing requests from the Inbox and expires an unscanned QR. */
  async handleCommands(): Promise<void> {
    const row = getWaAccount(this.db, this.accountId)
    const command = row?.command
    if (command) updateWaAccount(this.db, this.accountId, { command: null })
    if (command === 'connect' && !this.sock) await this.start()
    if (command === 'logout') await this.logout()
    if (command === 'pairing_code' && row?.pairingPhone) {
      await this.requestPairingCode(row.pairingPhone)
    }

    if (this.qrSince !== null && !this.connected && Date.now() - this.qrSince > QR_TIMEOUT_MS) {
      this.stop()
      if (!this.hasSession()) rmSync(this.authDir, { recursive: true, force: true })
      this.publish({ status: 'disconnected', qr: null, pairingCode: null, error: 'QR kedaluwarsa. Klik Hubungkan untuk QR baru.' })
    }
  }

  async requestPairingCode(phone: string): Promise<string | null> {
    const cleanPhone = phone.replace(/\D/g, '')
    if (!cleanPhone) {
      this.publish({ error: 'Nomor telepon tidak valid' })
      return null
    }

    if (!this.sock) {
      await this.start()
    }

    for (let i = 0; i < 20; i++) {
      if (this.sock) break
      await sleep(500)
    }

    if (!this.sock) {
      this.publish({ error: 'Gagal memulai koneksi WhatsApp' })
      return null
    }

    try {
      this.publish({ status: 'connecting', error: null })
      await sleep(1500)
      const code = await this.sock.requestPairingCode(cleanPhone)
      const formatted = code && code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : (code ?? null)
      this.publish({ status: 'qr', pairingCode: formatted, error: null })
      console.log(`Linked WhatsApp ${this.accountId} pairing code: ${formatted}`)
      return formatted
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`Linked WhatsApp ${this.accountId} requestPairingCode failed:`, err)
      this.publish({ error: `Gagal meminta kode pairing: ${msg}` })
      return null
    }
  }

  async start(): Promise<void> {
    this.wanted = true
    this.publish({ status: 'connecting', error: null })
    const baileys = await loadBaileys()
    const { state, saveCreds } = await baileys.useMultiFileAuthState(this.authDir)
    const version = await latestWaVersion(baileys)
    const sock = baileys.makeWASocket({
      auth: state,
      ...(version ? { version } : {}),
      browser: baileys.Browsers.ubuntu('LeadMap-AI'),
      logger: pino({ level: 'silent' }),
      markOnlineOnConnect: false,
      syncFullHistory: false,
    })
    this.sock = sock

    sock.ev.on('creds.update', saveCreds)
    sock.ev.on('connection.update', (update) => this.onConnectionUpdate(sock, update))
    sock.ev.on('messages.upsert', ({ messages, type }) => {
      const upserts = messages as InboundMessage[]
      if (type === 'notify') {
        const events = toInboundEvents(upserts).map((e) => ({ ...e, accountId: this.accountId }))
        // Photos are saved first so the AI can read them (a transfer proof, a product) before it replies.
        if (events.length > 0) {
          this.saveLeadPhotos(sock, upserts)
            .then(() => handleWaEvents(this.db, events))
            .catch((err) => console.error('Linked WhatsApp inbound failed:', err))
        }
      }
      // Messages typed on the phone itself. Wait a moment so the app's own sends are recorded
      // first under the same message id and are not mistaken for manual ones.
      const own = toOwnMessageEvents(upserts).map((e) => ({ ...e, accountId: this.accountId }))
      if (own.length > 0) {
        setTimeout(() => {
          const typed = own.filter((e) => e.kind !== 'own_message' || !this.appSent.has(e.waMessageId))
          if (typed.length === 0) return
          handleWaEvents(this.db, typed).catch((err) => console.error('Linked WhatsApp own message failed:', err))
        }, OWN_MESSAGE_DELAY_MS)
      }
    })
  }

  /** Downloads photos leads sent into the media folder; a failed download only means the AI cannot see it. */
  private async saveLeadPhotos(sock: WASocket, upserts: InboundMessage[]): Promise<void> {
    const baileys = await loadBaileys()
    for (const m of upserts) {
      if (m.key.fromMe || !m.key.id || !hasImage(m.message)) continue
      try {
        const data = await Promise.race([
          baileys.downloadMediaMessage(m as Parameters<typeof baileys.downloadMediaMessage>[0], 'buffer', {}, {
            logger: pino({ level: 'silent' }),
            reuploadRequest: sock.updateMediaMessage,
          }),
          sleep(PHOTO_DOWNLOAD_TIMEOUT_MS).then(() => null),
        ])
        if (data && data.length <= MAX_IMAGE_BYTES) saveImage(m.key.id, data)
      } catch (err) {
        console.error('Downloading a photo failed:', err)
      }
    }
  }

  private onConnectionUpdate(sock: WASocket, { connection, lastDisconnect, qr }: Partial<ConnectionState>): void {
    if (sock !== this.sock) return

    if (qr) {
      this.qrSince ??= Date.now()
      this.publish({ status: 'qr', qr: qr })
    }

    if (connection === 'open') {
      this.connected = true
      this.qrSince = null
      this.openedAt = Date.now()
      const phone = sock.user?.id.split(':')[0].split('@')[0]
      this.publish({ status: 'connected', qr: null, pairingCode: null, pairingPhone: null, phone: phone ? `+${phone}` : null, error: null })
      console.log(`Linked WhatsApp ${this.accountId} connected${phone ? ` as +${phone}` : ''}`)
    }

    if (connection === 'close') {
      this.connected = false
      this.sock = null
      const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode
      console.log(`Linked WhatsApp ${this.accountId} closed (code ${code ?? '?'}): ${lastDisconnect?.error?.message ?? ''}`)
      if (code === LOGGED_OUT) {
        this.wanted = false
        this.qrSince = null
        rmSync(this.authDir, { recursive: true, force: true })
        this.publish({ status: 'disconnected', qr: null, pairingCode: null, pairingPhone: null, phone: null, error: 'Perangkat dikeluarkan dari HP. Scan ulang untuk menghubungkan.' })
      } else if (this.wanted) {
        this.publish({ status: 'connecting' })
        // 515 right after scanning a QR just means "reconnect with the new credentials".
        // Otherwise back off (5s, 10s, 20s ... up to 2 min) while the connection keeps dropping.
        if (this.openedAt !== null && Date.now() - this.openedAt >= STABLE_MS) this.drops = 0
        this.openedAt = null
        this.drops++
        const delay = code === RESTART_REQUIRED ? 0 : Math.min(RECONNECT_MS * 2 ** (this.drops - 1), MAX_RECONNECT_MS)
        setTimeout(() => {
          if (this.wanted && !this.sock) this.start().catch((err) => console.error('Linked WhatsApp reconnect failed:', err))
        }, delay)
      } else {
        this.publish({ status: 'disconnected', qr: null, pairingCode: null, pairingPhone: null })
      }
    }
  }

  private stop(): void {
    this.wanted = false
    this.connected = false
    this.qrSince = null
    this.sock?.end(undefined)
    this.sock = null
  }

  async logout(): Promise<void> {
    const sock = this.sock
    this.wanted = false
    try {
      await sock?.logout()
    } catch {
      // Already disconnected; local credentials are removed below either way.
    }
    this.stop()
    rmSync(this.authDir, { recursive: true, force: true })
    this.publish({ status: 'disconnected', qr: null, pairingCode: null, pairingPhone: null, phone: null, error: null })
  }

  async sendTemplate(): Promise<{ messageId: string }> {
    throw new Error('Template hanya untuk WhatsApp Cloud API; akun tertaut mengirim teks biasa')
  }

  /** Ids of messages this app sent, so their echo is not taken for one typed on the phone. */
  private readonly appSent = new Set<string>()

  private rememberAppSent(id: string): void {
    this.appSent.add(id)
    if (this.appSent.size > 500) this.appSent.delete(this.appSent.values().next().value as string)
  }

  async sendTyping(to: string): Promise<void> {
    const sock = this.sock
    if (!sock || !this.connected) return
    const jid = `${to.replace(/\D/g, '')}@s.whatsapp.net`
    await sock.presenceSubscribe(jid).catch(() => {})
    await sock.sendPresenceUpdate('composing', jid).catch(() => {})
  }

  async sendText(to: string, body: string): Promise<{ messageId: string }> {
    const sock = this.sock
    if (!sock || !this.connected) throw new Error('WhatsApp tertaut belum terhubung')
    const [found] = (await sock.onWhatsApp(to.replace(/\D/g, ''))) ?? []
    if (!found?.exists) throw new WaApiError(400, 131026, 'Nomor tidak terdaftar di WhatsApp')

    // Look like a person typing rather than an instant bot reply.
    await sock.presenceSubscribe(found.jid).catch(() => {})
    await sock.sendPresenceUpdate('composing', found.jid).catch(() => {})
    await sleep(800 + Math.random() * 1200)
    await sock.sendPresenceUpdate('paused', found.jid).catch(() => {})

    const sent = await sock.sendMessage(found.jid, { text: body })
    const messageId = sent?.key.id ?? `linked-${Date.now()}`
    this.rememberAppSent(messageId)
    return { messageId }
  }

  async sendImage(to: string, image: Buffer | string, caption?: string): Promise<{ messageId: string }> {
    const sock = this.sock
    if (!sock || !this.connected) throw new Error('WhatsApp tertaut belum terhubung')
    const [found] = (await sock.onWhatsApp(to.replace(/\D/g, ''))) ?? []
    if (!found?.exists) throw new WaApiError(400, 131026, 'Nomor tidak terdaftar di WhatsApp')

    let imageBuffer: Buffer
    if (Buffer.isBuffer(image)) {
      imageBuffer = image
    } else {
      const resolved = resolveImagePath(image)
      if (existsSync(resolved)) {
        imageBuffer = readFileSync(resolved)
      } else if (image.startsWith('http://') || image.startsWith('https://')) {
        const res = await fetch(image)
        if (!res.ok) throw new Error(`Gagal mengunduh gambar: ${res.statusText}`)
        imageBuffer = Buffer.from(await res.arrayBuffer())
      } else {
        throw new Error(`File gambar tidak ditemukan: ${image}`)
      }
    }

    await sock.presenceSubscribe(found.jid).catch(() => {})
    await sock.sendPresenceUpdate('composing', found.jid).catch(() => {})
    await sleep(600 + Math.random() * 800)
    await sock.sendPresenceUpdate('paused', found.jid).catch(() => {})

    const sent = await sock.sendMessage(found.jid, {
      image: imageBuffer,
      ...(caption ? { caption } : {}),
    })
    const messageId = sent?.key.id ?? `linked-${Date.now()}`
    this.rememberAppSent(messageId)
    return { messageId }
  }
}
