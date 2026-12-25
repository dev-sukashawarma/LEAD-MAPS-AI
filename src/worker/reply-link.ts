import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import type { ConnectionState, proto, WASocket } from 'baileys'
import pino from 'pino'
import type { Db } from '@/lib/db/client'
import type { WaAccount } from '@/lib/db/schema'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { getUploadedFile } from '@/lib/media/store'
import { connectedAccounts, getWaAccount, listWaAccounts, updateWaAccount } from '@/lib/wa-accounts/repo'
import type { SendOptions, WhatsAppClient } from '@/lib/whatsapp/client'
import { LINKED_ID_PREFIX } from '@/lib/whatsapp/echo'
import type { WaEvent } from '@/lib/whatsapp/events'
import { NotSentError, UncertainSendError } from '@/lib/whatsapp/send-errors'

// Worker-only: Baileys keeps a live socket, so it must never be imported by the web app.
// It is an unofficial WhatsApp Web client, used only to answer leads who already replied. Openers go through
// SendWia, and incoming messages are read from SendWia too: reading them here as well would record them twice.

// Baileys (and its whatsapp-rust-bridge dependency) ship ESM only, so load them with import().
const loadBaileys = () => import('baileys')
type Baileys = Awaited<ReturnType<typeof loadBaileys>>

// DisconnectReason values from Baileys.
const RESTART_REQUIRED = 515
/** Closes that trying again cannot fix, and what the owner should know. */
const FINAL_CLOSES: Record<number, string> = {
  401: 'Perangkat dikeluarkan dari HP. Balasan sekarang lewat SendWia. Scan ulang untuk menghubungkan lagi.',
  403: 'WhatsApp menolak nomor ini. Cek kondisi nomornya di WhatsApp di HP. Balasan sekarang lewat SendWia.',
  411: 'WhatsApp di HP belum mendukung perangkat tertaut. Perbarui aplikasinya, lalu scan ulang. Balasan sekarang lewat SendWia.',
}
const RECONNECTING = 'Terputus, mencoba menyambung lagi. Sementara ini balasan lewat SendWia dan bisa berbayar.'
const STILL_ON_PHONE = 'Perangkatnya belum sempat dikeluarkan dari HP. Hapus sendiri di WhatsApp > Perangkat tertaut.'

const QR_TIMEOUT_MS = 3 * 60_000
const RECONNECT_MS = 5_000
const MAX_RECONNECT_MS = 2 * 60_000
/** A connection that stayed up this long counts as healthy again. */
const STABLE_MS = 5 * 60_000
const SEND_TIMEOUT_MS = 45_000
const LOOKUP_TIMEOUT_MS = 10_000
const HEARTBEAT_MS = 15_000
/** Sent messages kept so a phone that could not decrypt one can ask for it again. */
const KEEP_SENT = 200

const digits = (phone: string | null | undefined) => (phone ?? '').replace(/\D/g, '')

/** Waits for `work`, but no longer than `ms`. */
function within<T>(work: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms)
  })
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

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

/** WebMessageInfo.Status: 0 error, 2 server, 3 delivered, 4 read, 5 played. */
export function linkedStatus(status: number | null | undefined): 'failed' | 'sent' | 'delivered' | 'read' | null {
  if (status === 0) return 'failed'
  if (status === 2) return 'sent'
  if (status === 3) return 'delivered'
  return status === 4 || status === 5 ? 'read' : null
}

/** One official number, linked a second time as a device by scanning a QR code (like WhatsApp Web). */
export class ReplyLink {
  private sock: WASocket | null = null
  private connected = false
  private wanted = false
  private qrSince: number | null = null
  /** Drops in a row without a stable connection in between; each one waits longer before reconnecting. */
  private drops = 0
  private openedAt: number | null = null
  private readonly sent = new Map<string, proto.IMessage>()
  /** WhatsApp addresses already looked up, by phone. */
  private readonly addresses = new Map<string, string>()
  private lastQr: string | null = null
  private leaving: Promise<void> | null = null

  constructor(
    private readonly db: Db,
    readonly accountId: number,
    private readonly authDir: string,
  ) {}

  /** True only for a device that finished linking (creds exist before the QR is scanned too). */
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

  private publish(patch: Partial<Pick<WaAccount, 'linkStatus' | 'linkQr' | 'linkError'>>): void {
    updateWaAccount(this.db, this.accountId, patch)
  }

  private fail(err: unknown): void {
    console.error(`Reply link ${this.accountId} failed:`, err)
    if (this.sock) return
    this.wanted = false
    this.publish({ linkStatus: 'off', linkQr: null, linkError: 'Gagal memulai koneksi. Coba hubungkan lagi.' })
  }

  /** Picks up a finished link after a restart, or clears what an interrupted one left behind. */
  resume(): void {
    if (this.hasSession()) this.start().catch((err) => this.retry(err))
    else if (getWaAccount(this.db, this.accountId)?.linkCommand !== 'connect') this.publish({ linkStatus: 'off', linkQr: null })
  }

  /** Applies connect/logout requests from the "Kelola nomor" panel and expires an unscanned QR. */
  handleCommands(): void {
    if (this.leaving) return // the command waits until the old login is gone
    const command = getWaAccount(this.db, this.accountId)?.linkCommand
    if (command) updateWaAccount(this.db, this.accountId, { linkCommand: null })
    if (command === 'connect') {
      if (!this.sock && !this.wanted) this.start().catch((err) => this.fail(err))
      else if (this.connected) this.publishConnected()
      else if (this.lastQr) this.publish({ linkStatus: 'qr', linkQr: this.lastQr })
    }
    if (command === 'logout') this.logout()
    if (command === 'relink') {
      this.logout().then(() => {
        this.start().catch((err) => this.fail(err))
      })
    }

    if (this.qrSince !== null && !this.connected && !this.hasSession() && Date.now() - this.qrSince > QR_TIMEOUT_MS) {
      this.stop()
      this.forget()
      this.publish({ linkStatus: 'off', linkQr: null, linkError: 'QR kedaluwarsa. Klik Hubungkan untuk QR baru.' })
    }
  }

  private publishConnected(): void {
    updateWaAccount(this.db, this.accountId, { linkStatus: 'connected', linkQr: null, linkError: null, linkSeenAt: new Date() })
  }

  /** Tells the web app that this device still answers. */
  heartbeat(): void {
    if (this.isConnected()) updateWaAccount(this.db, this.accountId, { linkSeenAt: new Date() })
  }

  private async start(): Promise<void> {
    this.wanted = true
    // Reconnecting keeps the reason of the drop on show until it works again.
    this.publish({ linkStatus: 'connecting', ...(this.hasSession() ? {} : { linkError: null }) })
    const baileys = await loadBaileys()
    const { state, saveCreds } = await baileys.useMultiFileAuthState(this.authDir)
    const version = await latestWaVersion(baileys)
    if (!this.wanted || this.sock) return // unlinked, or started again, while this was loading
    const sock = baileys.makeWASocket({
      auth: state,
      ...(version ? { version } : {}),
      browser: baileys.Browsers.ubuntu('LeadMap-AI'),
      logger: pino({ level: 'silent' }),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      getMessage: async (key) => (key.id ? this.sent.get(key.id) : undefined),
    })
    this.sock = sock
    // Not after an unlink: the folder is gone then, and an error here would have no one to catch it.
    sock.ev.on('creds.update', () => {
      if (this.sock === sock) saveCreds().catch((err) => console.error(`Reply link ${this.accountId} could not save its login:`, err))
    })
    sock.ev.on('connection.update', (update) => this.onConnectionUpdate(sock, update))
    sock.ev.on('messages.update', (updates) => {
      const events = updates.flatMap(({ key, update }): WaEvent[] => {
        const status = linkedStatus(update.status)
        if (key.fromMe && status === 'failed') {
          const code = update.messageStubParameters?.[0]
          this.publish({ linkError: `WhatsApp menolak balasan terakhir lewat perangkat ini${code ? ` (kode ${code})` : ''}. Chat-nya ditandai perlu dibalas.` })
        }
        return key.fromMe && key.id && status ? [{ kind: 'status', waMessageId: `${LINKED_ID_PREFIX}${key.id}`, status }] : []
      })
      if (events.length > 0) handleWaEvents(this.db, events).catch((err) => console.error('Reply link status failed:', err))
    })
  }

  private retry(err: unknown): void {
    console.error(`Reply link ${this.accountId} reconnect failed:`, err)
    this.reconnectLater()
  }

  /** 5s, 10s, 20s ... up to 2 minutes while the connection keeps dropping. */
  private reconnectLater(delay = Math.min(RECONNECT_MS * 2 ** this.drops++, MAX_RECONNECT_MS)): void {
    setTimeout(() => {
      if (this.wanted && !this.sock) this.start().catch((err) => this.retry(err))
    }, delay)
  }

  private onConnectionUpdate(sock: WASocket, { connection, lastDisconnect, qr, isNewLogin }: Partial<ConnectionState>): void {
    // While leaving, the close that logout() itself causes is not news.
    if (sock !== this.sock || this.leaving) return

    if (isNewLogin) {
      // Scanned: from here on it is no longer a QR that can expire.
      this.qrSince = null
      this.lastQr = null
      this.publish({ linkStatus: 'connecting', linkQr: null })
    }

    if (qr) {
      this.qrSince ??= Date.now()
      this.lastQr = qr
      this.publish({ linkStatus: 'qr', linkQr: qr })
    }

    if (connection === 'open') {
      const linked = digits(sock.user?.id.split(':')[0].split('@')[0])
      const official = getWaAccount(this.db, this.accountId)?.phone
      // A reply from any other number would reach the lead as a stranger.
      if (linked !== digits(official)) {
        this.logout(`Nomor yang di-scan (+${linked}) bukan nomor ini. Scan dari HP yang memakai ${official ?? 'nomor Official ini'}.`)
        return
      }
      this.connected = true
      this.qrSince = null
      this.lastQr = null
      this.openedAt = Date.now()
      this.publishConnected()
      console.log(`Reply link ${this.accountId} connected`)
    }

    if (connection === 'close') {
      this.connected = false
      this.sock = null
      const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode
      console.log(`Reply link ${this.accountId} closed (code ${code ?? '?'}): ${lastDisconnect?.error?.message ?? ''}`)
      const final = code === undefined ? undefined : FINAL_CLOSES[code]
      if (final) {
        this.wanted = false
        this.qrSince = null
        this.lastQr = null
        this.forget()
        this.publish({ linkStatus: 'off', linkQr: null, linkError: final })
      } else if (this.wanted) {
        // 515 right after scanning a QR just means "reconnect with the new credentials".
        const restart = code === RESTART_REQUIRED
        this.publish({ linkStatus: 'connecting', linkQr: null, ...(this.hasSession() && !restart ? { linkError: RECONNECTING } : {}) })
        if (!this.hasSession()) this.qrSince = null // the next QR gets its own three minutes
        this.lastQr = null
        if (this.openedAt !== null && Date.now() - this.openedAt >= STABLE_MS) this.drops = 0
        this.openedAt = null
        this.reconnectLater(restart ? 0 : undefined)
      }
    }
  }

  private stop(): void {
    this.wanted = false
    this.connected = false
    this.qrSince = null
    this.lastQr = null
    const sock = this.sock
    this.sock = null
    if (sock) Promise.resolve(sock.end(undefined)).catch(() => {})
  }

  private forget(): void {
    rmSync(this.authDir, { recursive: true, force: true })
  }

  /** Unlinks the device on the phone and forgets the login. Never rejects. */
  logout(reason: string | null = null): Promise<void> {
    this.leaving ??= this.leave(reason).finally(() => (this.leaving = null))
    return this.leaving
  }

  private async leave(reason: string | null): Promise<void> {
    const sock = this.sock
    this.wanted = false
    this.connected = false
    this.publish({ linkStatus: 'off', linkQr: null, linkError: reason })
    if (this.hasSession()) {
      try {
        if (!sock) throw new NotSentError('not connected')
        await within(sock.logout(), LOOKUP_TIMEOUT_MS, () => new Error('logout timed out'))
      } catch (err) {
        console.error(`Reply link ${this.accountId} could not unlink itself:`, err)
        this.publish({ linkError: [reason, STILL_ON_PHONE].filter(Boolean).join(' ') })
      }
    }
    this.stop()
    this.forget()
  }

  /** The lead's WhatsApp address. Nothing has been sent yet, so every failure here is safe to route elsewhere. */
  private async addressOf(sock: WASocket, to: string): Promise<string> {
    const phone = digits(to)
    const known = this.addresses.get(phone)
    if (known) return known
    const found = await within(sock.onWhatsApp(phone), LOOKUP_TIMEOUT_MS, () => new NotSentError('WhatsApp tidak menjawab')).catch((err) => {
      throw err instanceof NotSentError ? err : new NotSentError(err instanceof Error ? err.message : String(err))
    })
    // No answer at all is a connection problem, not a number without WhatsApp.
    if (!found?.[0]) throw new NotSentError('WhatsApp tidak menjawab')
    if (!found[0].exists) throw new NotSentError('Nomor tidak terdaftar di WhatsApp')
    this.addresses.set(phone, found[0].jid)
    return found[0].jid
  }

  private async send(to: string, content: Parameters<WASocket['sendMessage']>[1]): Promise<{ messageId: string }> {
    const sock = this.sock
    if (!sock || !this.connected) throw new NotSentError('Perangkat tertaut tidak terhubung')
    const jid = await this.addressOf(sock, to)
    if (!this.isConnected() || this.sock !== sock) throw new NotSentError('Perangkat tertaut terputus')
    sock.sendPresenceUpdate('composing', jid).catch(() => {})
    const sent = await within(
      sock.sendMessage(jid, content),
      SEND_TIMEOUT_MS,
      () => new UncertainSendError('WhatsApp tidak menjawab saat mengirim lewat perangkat tertaut'),
    )
    const id = sent?.key.id
    if (!id) throw new UncertainSendError('WhatsApp tidak mengembalikan id pesan')
    if (sent.message) this.sent.set(id, sent.message)
    if (this.sent.size > KEEP_SENT) this.sent.delete(this.sent.keys().next().value as string)
    return { messageId: `${LINKED_ID_PREFIX}${id}` }
  }

  sendText(to: string, body: string): Promise<{ messageId: string }> {
    return this.send(to, { text: body })
  }

  async sendImage(to: string, image: string, caption?: string): Promise<{ messageId: string }> {
    const file = /^https?:\/\//.test(image) ? { url: image } : getUploadedFile(image)
    if (!file) throw new Error(`File gambar tidak ditemukan: ${path.basename(image)}`)
    return this.send(to, { image: file, ...(caption ? { caption } : {}) })
  }
}

/** What HybridWhatsApp needs from a link. */
export type LinkedSender = Pick<ReplyLink, 'isConnected' | 'sendText' | 'sendImage'>

/**
 * Openers always go through SendWia. Replies leave through the number's linked device while it is connected, and
 * through SendWia otherwise, so a phone that went offline never leaves a lead without an answer.
 */
export class HybridWhatsApp implements WhatsAppClient {
  constructor(
    private readonly db: Db,
    private readonly official: WhatsAppClient,
    private readonly linkOf: (accountId: number) => LinkedSender | undefined,
  ) {}

  private link(from?: number | null): LinkedSender | null {
    const account = from == null ? connectedAccounts(this.db)[0] : getWaAccount(this.db, from)
    if (account?.status !== 'connected') return null
    const link = this.linkOf(account.id)
    return link?.isConnected() ? link : null
  }

  sendTemplate(to: string, template: { id: number; params: string[] }, from?: number | null, options?: SendOptions) {
    return this.official.sendTemplate(to, template, from, options)
  }

  /** Takes the official route only when the linked device surely sent nothing; otherwise the lead could get it twice. */
  private async reply(from: number | null | undefined, linked: (link: LinkedSender) => Promise<{ messageId: string }>, official: () => Promise<{ messageId: string }>) {
    const link = this.link(from)
    if (!link) return official()
    try {
      return await linked(link)
    } catch (err) {
      if (!(err instanceof NotSentError)) throw err
      console.error(`Reply goes through SendWia instead: ${err.message}`)
      return official()
    }
  }

  async sendText(to: string, body: string, from?: number | null, options?: SendOptions) {
    return this.reply(from, (link) => link.sendText(to, body), () => this.official.sendText(to, body, from, options))
  }

  async sendImage(to: string, image: string, caption?: string, from?: number | null, options?: SendOptions) {
    return this.reply(from, (link) => link.sendImage(to, image, caption), () => this.official.sendImage(to, image, caption, from, options))
  }
}

/** The linked devices of one workspace. */
export class ReplyLinks {
  private readonly links = new Map<number, ReplyLink>()
  /** Its own timer: a slow AI answer must not make a healthy device look gone. */
  private readonly beat = setInterval(() => {
    for (const link of this.links.values()) link.heartbeat()
  }, HEARTBEAT_MS)

  constructor(
    private readonly db: Db,
    private readonly dir: string,
  ) {
    this.beat.unref()
    // Logins of numbers that were removed while the worker was not running.
    const known = new Set(listWaAccounts(db).map((a) => String(a.id)))
    if (existsSync(dir)) for (const name of readdirSync(dir)) if (!known.has(name)) rmSync(path.join(dir, name), { recursive: true, force: true })
  }

  /** Follows the numbers in the database; never waits for the network. */
  sync(): void {
    const rows = listWaAccounts(this.db)
    for (const row of rows) {
      let link = this.links.get(row.id)
      if (!link) {
        link = new ReplyLink(this.db, row.id, path.join(this.dir, String(row.id)))
        this.links.set(row.id, link)
        link.resume()
      }
      link.handleCommands()
    }
    for (const [id, link] of this.links) {
      if (rows.some((r) => r.id === id)) continue
      this.links.delete(id)
      link.logout()
    }
  }

  /** The worker stops: from now on the web app sends manual replies itself. */
  close(): void {
    clearInterval(this.beat)
    for (const id of this.links.keys()) updateWaAccount(this.db, id, { linkSeenAt: null })
  }

  wrap(official: WhatsAppClient): WhatsAppClient {
    return new HybridWhatsApp(this.db, official, (id) => this.links.get(id))
  }
}
