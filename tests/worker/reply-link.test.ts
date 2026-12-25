import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getConversationDetail, listConversations, processManualReplies, sendManualReply, addMessage } from '@/lib/conversations/repo'
import type { Db } from '@/lib/db/client'
import { conversations, jobs, messages, outbox, waAccounts } from '@/lib/db/schema'
import { processAiJobs } from '@/lib/inbound/ai-jobs'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { recoverUnansweredChats } from '@/lib/inbound/ai-jobs'
import { markOptedOut } from '@/lib/leads/opt-out'
import { ALERT_TITLE } from '@/lib/alerts/title'
import { NotSentError, UncertainSendError } from '@/lib/whatsapp/send-errors'
import { processOutbox } from '@/lib/queue/outbox'
import { pollStatuses } from '@/lib/sendwia/sync'
import { accountView, getWaAccount, replyLinkReady, updateWaAccount } from '@/lib/wa-accounts/repo'
import { HybridWhatsApp, linkedStatus, ReplyLink, ReplyLinks, type LinkedSender } from '@/worker/reply-link'
import { testDb } from '../helpers/db'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'
import { startBatch } from '../helpers/outreach'
import { fakeSendwia } from '../helpers/sendwia'
import { linkWhatsApp } from '../helpers/wa'

const NOW = new Date('2026-12-25T06:00:00Z')
const HOUR = 60 * 60_000
const LEAD = '+6281234500000'

/** The socket of a fake Baileys; `emit` plays WhatsApp's side. */
const wa = vi.hoisted(() => ({ socks: [] as any[], user: '628111:7@s.whatsapp.net' }))
vi.mock('baileys', () => ({
  fetchLatestWaWebVersion: async () => ({ isLatest: true, version: [2, 3000, 1] }),
  fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 0] }),
  useMultiFileAuthState: async () => ({ state: {}, saveCreds: () => {} }),
  Browsers: { ubuntu: (name: string) => ['Ubuntu', name, '1'] },
  makeWASocket: () => {
    const handlers: Record<string, (data: unknown) => void> = {}
    const sock = {
      user: { id: wa.user },
      ev: { on: (name: string, fn: (data: unknown) => void) => void (handlers[name] = fn) },
      emit: (name: string, data: unknown) => handlers[name]?.(data),
      handlers,
      onWhatsApp: async (n: string) => [{ exists: true, jid: `${n}@s.whatsapp.net` }],
      sendPresenceUpdate: async () => {},
      sendMessage: vi.fn(async (_jid: string, content: unknown) => ({ key: { id: `3EB0${sock.sendMessage.mock.calls.length}` }, message: content })),
      logout: vi.fn(async () => {}),
      end: vi.fn(),
    }
    wa.socks.push(sock)
    return sock
  },
}))

let quiet: ReturnType<typeof vi.spyOn>[]
beforeEach(() => {
  wa.socks.length = 0
  wa.user = '628111:7@s.whatsapp.net'
  quiet = [vi.spyOn(console, 'log').mockImplementation(() => {}), vi.spyOn(console, 'error').mockImplementation(() => {})]
})
afterEach(() => quiet.forEach((q) => q.mockRestore()))

/** One official number and a lead who already replied. */
function setup({ linked = true, inbound = NOW as Date | null } = {}) {
  const db = testDb()
  const account = linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' })
  if (linked) updateWaAccount(db, account.id, { linkStatus: 'connected', linkSeenAt: new Date() })
  const lead = insertLead(db, { phoneE164: LEAD })
  const conv = db.insert(conversations).values({ leadId: lead.id, waAccountId: account.id, waFromPhone: '+628111', lastInboundAt: inbound, updatedAt: NOW }).returning().get()
  db.insert(messages).values({ conversationId: conv.id, direction: 'out', author: 'template', body: 'Halo', waMessageId: 'wamid.open', status: 'read', createdAt: NOW }).run()
  return { db, account, lead, conv }
}

/** The two routes, so a test can see which one a message took. */
function routes(db: Db, connected = true) {
  const official = fakeWa()
  const sent: { to: string; body: string }[] = []
  const link: LinkedSender = {
    isConnected: () => connected,
    sendText: async (to, body) => (sent.push({ to, body }), { messageId: `qr:L${sent.length}` }),
    sendImage: async (to, image) => (sent.push({ to, body: image }), { messageId: `qr:L${sent.length}` }),
  }
  return { official, sent, client: new HybridWhatsApp(db, official.client, () => link) }
}
const out = (db: Db) => db.select().from(messages).where(eq(messages.direction, 'out')).all().filter((m) => m.waMessageId !== 'wamid.open')
const own = (body: string, id = 'wamid.echo', at = NOW) => ({ kind: 'own_message' as const, to: LEAD.slice(1), waMessageId: id, body, timestamp: at.getTime(), accountId: 1 })

describe('which route a message takes', () => {
  it('opens chats through SendWia even while the linked device is connected', async () => {
    const { db, account } = setup()
    const fresh = insertLead(db)
    startBatch(db, [fresh.id], NOW, { waAccountIds: [account.id] })
    const r = routes(db)
    await processOutbox(db, r.client, NOW)
    expect(r.official.calls).toMatchObject([{ kind: 'template', from: account.id }])
    expect(r.sent).toEqual([])
    expect(db.select().from(outbox).get()!.status).toBe('sent')
  })

  it('answers through the linked device, and through SendWia when it is offline', async () => {
    for (const connected of [true, false]) {
      const { db, conv } = setup({ linked: connected })
      const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Harganya?' }, NOW)
      db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id } }).run()
      const r = routes(db, connected)
      await processAiJobs(db, r.client, { respond: async () => ({ reply: 'Rp1.000 Kak', intent: 'question' as const }) }, new Date(NOW.getTime() + 30_000))
      expect([r.sent.length, r.official.calls.length]).toEqual(connected ? [1, 0] : [0, 1])
    }
  })

  it('does not repeat a reply over SendWia after the linked device failed: it may have arrived', async () => {
    const { db } = setup()
    const official = fakeWa()
    const link: LinkedSender = { isConnected: () => true, sendText: async () => { throw new Error('timeout') }, sendImage: async () => ({ messageId: 'x' }) }
    await expect(new HybridWhatsApp(db, official.client, () => link).sendText(LEAD, 'Halo', 1)).rejects.toThrow('timeout')
    expect(official.calls).toEqual([])
  })

  it('leaves manual replies to the worker, which owns the device', async () => {
    const { db, conv } = setup()
    const web = fakeWa()
    expect(await sendManualReply(db, web.client, conv.id, 'Siap Kak', NOW)).toEqual({ ok: true })
    expect(web.calls).toEqual([])
    expect(out(db)).toMatchObject([{ author: 'human', status: 'pending', body: 'Siap Kak' }])
    const r = routes(db)
    expect(await processManualReplies(db, r.client, NOW)).toBe(1)
    expect(await processManualReplies(db, r.client, NOW)).toBe(0)
    expect(r.sent).toEqual([{ to: LEAD, body: 'Siap Kak' }])
    expect(out(db)).toMatchObject([{ status: 'sent', waMessageId: 'qr:L1' }])
  })

  it('may answer after 24 hours only with the linked device, and never someone who has not replied', async () => {
    const late = new Date(NOW.getTime() + 30 * HOUR)
    const linked = setup()
    expect(getConversationDetail(linked.db, linked.conv.id, late)!.canReply).toBe(true)
    expect(listConversations(linked.db, late)[0].missed).toBe(false)
    const plain = setup({ linked: false })
    expect(getConversationDetail(plain.db, plain.conv.id, late)!.canReply).toBe(false)
    const silent = setup({ inbound: null })
    expect(getConversationDetail(silent.db, silent.conv.id, NOW)!.canReply).toBe(false)
    expect(await sendManualReply(silent.db, fakeWa().client, silent.conv.id, 'Halo?', NOW)).toMatchObject({ ok: false })
  })
})

describe('SendWia reports our own replies as typed on the phone', () => {
  it('does not record them again or take them for the owner stepping in', async () => {
    const { db, conv } = setup()
    db.update(conversations).set({ needsHuman: true }).run()
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'Aku cek dulu ya\n\nKak', waMessageId: 'qr:A', status: 'sent' }, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: '[Foto]', mediaUrl: '/api/media/uploads/a.jpg', waMessageId: 'qr:B', status: 'sent' }, NOW)
    const res = await handleWaEvents(db, [own('Aku cek dulu ya Kak'), own('[Foto]', 'wamid.photo'), own('Aku cek dulu ya Kak')], NOW)
    expect(res.processed).toBe(0)
    expect(out(db).map((m) => m.echoId)).toEqual(['wamid.echo', 'wamid.photo'])
    expect(db.select().from(conversations).get()!.needsHuman).toBe(true)
  })

  it('still records what the owner really typed, also the same words a second time', async () => {
    const { db, conv } = setup()
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'Siap Kak', waMessageId: 'qr:A', status: 'sent' }, NOW)
    await handleWaEvents(db, [own('Siap Kak', 'w1'), own('Siap Kak', 'w2'), own('Ini saya sendiri', 'w3')], NOW)
    expect(out(db).map((m) => [m.author, m.body])).toEqual([['ai', 'Siap Kak'], ['human', 'Siap Kak'], ['human', 'Ini saya sendiri']])
  })

  it('takes back a report that arrived before the reply was recorded', async () => {
    const { db, conv } = setup()
    await handleWaEvents(db, [own('Halo Kak', 'w1', new Date())], new Date())
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'Halo Kak', waMessageId: 'qr:A', status: 'sent' })
    expect(out(db)).toMatchObject([{ author: 'ai', waMessageId: 'qr:A', echoId: 'w1' }])
    expect((await handleWaEvents(db, [own('Halo Kak', 'w1', new Date())], new Date())).processed).toBe(0)
  })

  it('does not ask SendWia about messages it never sent', async () => {
    const { db, conv } = setup()
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'x', waMessageId: 'qr:A', status: 'sent' }, NOW)
    const s = fakeSendwia()
    await pollStatuses(db, s.api, NOW)
    expect(s.requests).toHaveLength(0)
  })
})

describe('ReplyLink', () => {
  function link() {
    const s = setup({ linked: false })
    const dir = path.join(mkdtempSync(path.join(tmpdir(), 'link-')), '1')
    const device = new ReplyLink(s.db, s.account.id, dir)
    const row = () => getWaAccount(s.db, s.account.id)!
    const scan = async () => {
      updateWaAccount(s.db, s.account.id, { linkCommand: 'connect' })
      device.handleCommands()
      await vi.waitFor(() => expect(wa.socks).toHaveLength(1))
      mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(dir, 'creds.json'), JSON.stringify({ me: { id: wa.user } }))
      return wa.socks[0]
    }
    return { ...s, device, dir, row, scan }
  }

  it('shows the QR, then sends from the number and follows the delivery', async () => {
    const { db, device, row, scan, conv } = link()
    const sock = await scan()
    sock.emit('connection.update', { qr: 'kode' })
    expect(row()).toMatchObject({ linkStatus: 'qr', linkQr: 'kode', linkCommand: null })
    sock.emit('connection.update', { connection: 'open' })
    expect(row()).toMatchObject({ linkStatus: 'connected', linkQr: null })

    const { messageId } = await device.sendText(LEAD, 'Halo')
    expect(sock.sendMessage).toHaveBeenCalledWith('6281234500000@s.whatsapp.net', { text: 'Halo' })
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'Halo', waMessageId: messageId, status: 'sent' }, NOW)
    sock.emit('messages.update', [{ key: { fromMe: true, id: messageId.slice(3) }, update: { status: 4 } }])
    await vi.waitFor(() => expect(out(db)[0].status).toBe('read'))
  })

  it('refuses a phone with another number and unlinks it', async () => {
    wa.user = '628999:1@s.whatsapp.net'
    const { device, dir, row, scan } = link()
    const sock = await scan()
    sock.emit('connection.update', { connection: 'open' })
    await vi.waitFor(() => expect(existsSync(dir)).toBe(false))
    expect(sock.logout).toHaveBeenCalled()
    expect(device.isConnected()).toBe(false)
    expect(row()).toMatchObject({ linkStatus: 'off', linkError: expect.stringContaining('+628999') })
  })

  it('goes back to SendWia when the device is removed on the phone', async () => {
    const { device, dir, row, scan } = link()
    const sock = await scan()
    sock.emit('connection.update', { connection: 'open' })
    sock.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 }, message: 'x' } } })
    expect(device.isConnected()).toBe(false)
    expect(existsSync(dir)).toBe(false)
    expect(row()).toMatchObject({ linkStatus: 'off', linkError: expect.stringContaining('Scan ulang') })
  })

  it('never reads incoming messages here: SendWia already reports them', async () => {
    const { scan } = link()
    expect(Object.keys((await scan()).handlers)).toEqual(['creds.update', 'connection.update', 'messages.update'])
  })

  it('maps delivery codes', () => {
    expect([0, 1, 2, 3, 4, 5, null].map(linkedStatus)).toEqual(['failed', null, 'sent', 'delivered', 'read', 'read', null])
  })
})

describe('ReplyLinks', () => {
  it('forgets logins of numbers that no longer exist, and marks an unfinished link as off', () => {
    const { db, account } = setup()
    const dir = mkdtempSync(path.join(tmpdir(), 'links-'))
    mkdirSync(path.join(dir, '99'))
    const links = new ReplyLinks(db, dir)
    expect(readdirSync(dir)).toEqual([])
    links.sync() // "connected" was left by a worker that stopped, but there is no login on disk
    expect(getWaAccount(db, account.id)!.linkStatus).toBe('off')
    expect(wa.socks).toHaveLength(0)
    db.update(waAccounts).set({ linkStatus: 'off' }).run()
  })
})

describe('found in review', () => {
  /** A client whose linked device fails with `err`. */
  function failing(db: Db, err: Error) {
    const official = fakeWa()
    const link: LinkedSender = { isConnected: () => true, sendText: async () => { throw err }, sendImage: async () => { throw err } }
    return { official, client: new HybridWhatsApp(db, official.client, () => link) }
  }
  const queue = (db: Db, id: number, at = NOW, over = {}) =>
    db.insert(messages).values({ conversationId: id, direction: 'out', author: 'human', body: 'Siap Kak', status: 'pending', createdAt: at, ...over }).returning().get()

  it('switches to SendWia when the device surely sent nothing', async () => {
    const { db } = setup()
    const f = failing(db, new NotSentError('WhatsApp tidak menjawab'))
    await f.client.sendText(LEAD, 'Halo', 1)
    expect(f.official.calls).toMatchObject([{ kind: 'text', body: 'Halo' }])
  })

  it('brings a chat back to the owner when WhatsApp refuses a reply afterwards', async () => {
    const { db, conv } = setup()
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Harganya?' }, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'Rp1.000', waMessageId: 'qr:A', status: 'sent' }, NOW)
    await handleWaEvents(db, [{ kind: 'status', waMessageId: 'qr:A', status: 'failed' }], NOW)
    expect(listConversations(db, NOW)[0].needsReply).toBe(true)
    expect(recoverUnansweredChats(db, NOW)).toBe(0)
  })

  it('never repeats a manual reply that may have left', async () => {
    const { db, conv } = setup()
    queue(db, conv.id)
    const f = failing(db, new UncertainSendError('timeout'))
    await processManualReplies(db, f.client, NOW)
    expect(out(db)).toMatchObject([{ status: 'unknown' }])
    // SendWia's report settles it.
    await handleWaEvents(db, [own('Siap Kak')], NOW)
    expect(out(db)).toMatchObject([{ status: 'sent', echoId: 'wamid.echo' }])

    const cut = setup()
    queue(cut.db, cut.conv.id, NOW, { status: 'sending' }) // the worker was stopped while sending
    const r = routes(cut.db)
    await processManualReplies(cut.db, r.client, NOW)
    expect(r.sent).toEqual([])
    expect(out(cut.db)).toMatchObject([{ status: 'unknown' }])
  })

  it('shows a reply nobody could send as failed and puts the chat back on the list', async () => {
    const { db, conv } = setup()
    queue(db, conv.id)
    expect(await processManualReplies(db, undefined, NOW)).toBe(0)
    expect(out(db)).toMatchObject([{ status: 'pending' }])
    const r = routes(db)
    await processManualReplies(db, r.client, new Date(NOW.getTime() + HOUR))
    expect(r.sent).toEqual([])
    expect(out(db)).toMatchObject([{ status: 'failed' }])
    expect(db.select().from(conversations).get()!.needsHuman).toBe(true)
  })

  it('waits a moment for a device that is reconnecting instead of paying', async () => {
    const { db, account, conv } = setup()
    updateWaAccount(db, account.id, { linkStatus: 'connecting' })
    queue(db, conv.id)
    const r = routes(db, false)
    await processManualReplies(db, r.client, new Date(NOW.getTime() + 20_000))
    expect(r.official.calls).toEqual([])
    await processManualReplies(db, r.client, new Date(NOW.getTime() + 70_000))
    expect(r.official.calls).toHaveLength(1)
  })

  it('does not trust a device the worker stopped reporting', async () => {
    const { db, account, conv } = setup()
    updateWaAccount(db, account.id, { linkSeenAt: new Date(Date.now() - 5 * 60_000) })
    expect(replyLinkReady(db, account.id)).toBe(false)
    expect((await accountView(getWaAccount(db, account.id)!)).link).toMatchObject({ status: 'connecting', error: expect.stringContaining('Worker') })
    const web = fakeWa()
    await sendManualReply(db, web.client, conv.id, 'Siap', NOW)
    expect(web.calls).toHaveLength(1)
  })

  it('sends nothing more to a lead who opted out', async () => {
    const { db, conv, lead } = setup()
    queue(db, conv.id)
    markOptedOut(db, { id: lead.id, phoneE164: LEAD }, 'keyword', NOW)
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'kok masih ada chat?' }, NOW)
    db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id } }).run()
    const r = routes(db)
    await processManualReplies(db, r.client, NOW)
    await processAiJobs(db, r.client, { respond: async () => ({ reply: 'Halo Kak', intent: 'question' as const }) }, new Date(NOW.getTime() + 30_000))
    expect(r.sent).toEqual([])
  })

  it('does not start a forced answer over after a restart', async () => {
    const { db, conv } = setup()
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Harganya?' }, NOW)
    db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id, forceReply: true }, createdAt: NOW }).run()
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'satu', waMessageId: 'qr:A', status: 'sent' }, new Date(NOW.getTime() + 1000))
    const r = routes(db)
    await processAiJobs(db, r.client, { respond: async () => ({ reply: 'satu\n\ndua', intent: 'question' as const }) }, new Date(NOW.getTime() + 30_000))
    expect(r.sent).toEqual([])
  })

  it('does not take its own alert for the owner answering a test chat', async () => {
    const { db } = setup()
    db.update(conversations).set({ needsHuman: true }).run()
    await handleWaEvents(db, [own(`${ALERT_TITLE}\nToko B`)], NOW)
    expect(out(db)).toEqual([])
    expect(db.select().from(conversations).get()!.needsHuman).toBe(true)
  })

  describe('of the connection', () => {
    function connect(opts: { session?: boolean } = {}) {
      const s = setup({ linked: false })
      const dir = path.join(mkdtempSync(path.join(tmpdir(), 'link-')), '1')
      const device = new ReplyLink(s.db, s.account.id, dir)
      const row = () => getWaAccount(s.db, s.account.id)!
      const command = (linkCommand: 'connect' | 'logout' | 'relink') => {
        updateWaAccount(s.db, s.account.id, { linkCommand })
        device.handleCommands()
      }
      const session = () => {
        mkdirSync(dir, { recursive: true })
        writeFileSync(path.join(dir, 'creds.json'), JSON.stringify({ me: { id: wa.user } }))
      }
      const open = async () => {
        command('connect')
        await vi.waitFor(() => expect(wa.socks).toHaveLength(1))
        if (opts.session !== false) session()
        wa.socks[0].emit('connection.update', { connection: 'open' })
        return wa.socks[0]
      }
      return { ...s, device, dir, row, command, session, open }
    }
    const close = (statusCode: number) => ({ connection: 'close', lastDisconnect: { error: { output: { statusCode }, message: 'x' } } })

    it('says nothing was sent when WhatsApp does not answer the lookup', async () => {
      const c = connect()
      const sock = await c.open()
      sock.onWhatsApp = async () => undefined
      await expect(c.device.sendText(LEAD, 'Halo')).rejects.toBeInstanceOf(NotSentError)
      expect(sock.sendMessage).not.toHaveBeenCalled()
    })

    it('explains that replies cost money while it reconnects, until it is back', async () => {
      const c = connect()
      const sock = await c.open()
      sock.emit('connection.update', close(428))
      expect(c.row()).toMatchObject({ linkStatus: 'connecting', linkError: expect.stringContaining('berbayar') })
      expect(replyLinkReady(c.db, c.account.id)).toBe(false)
    })

    it.each([403, 411])('gives up on close %i and tells why', async (code) => {
      const c = connect()
      const sock = await c.open()
      sock.emit('connection.update', close(code))
      expect(c.row()).toMatchObject({ linkStatus: 'off', linkError: expect.stringContaining('SendWia') })
    })

    it('does not expire a QR that was already scanned', async () => {
      const c = connect()
      c.command('connect')
      await vi.waitFor(() => expect(wa.socks).toHaveLength(1))
      wa.socks[0].emit('connection.update', { qr: 'kode' })
      wa.socks[0].emit('connection.update', { isNewLogin: true })
      c.session()
      const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 4 * 60_000)
      c.device.handleCommands()
      later.mockRestore()
      expect(existsSync(c.dir)).toBe(true)
      expect(c.row().linkStatus).toBe('connecting')
    })

    it('unlinks first, then shows a new QR, when both were asked for at once', async () => {
      const c = connect()
      const sock = await c.open()
      c.command('relink')
      await vi.waitFor(() => expect(wa.socks).toHaveLength(2))
      expect(sock.logout).toHaveBeenCalled()
      wa.socks[1].emit('connection.update', { qr: 'baru' })
      expect(c.row()).toMatchObject({ linkStatus: 'qr', linkQr: 'baru' })
    })

    it('answers a second "connect" with the state it is in', async () => {
      const c = connect()
      await c.open()
      updateWaAccount(c.db, c.account.id, { linkStatus: 'connecting' })
      c.command('connect')
      expect(c.row().linkStatus).toBe('connected')
    })

    it('asks the owner to remove the device by hand when it cannot unlink itself', async () => {
      const c = connect()
      const sock = await c.open()
      sock.emit('connection.update', close(408))
      c.command('logout')
      await vi.waitFor(() => expect(existsSync(c.dir)).toBe(false))
      expect(c.row()).toMatchObject({ linkStatus: 'off', linkError: expect.stringContaining('Perangkat tertaut') })
    })
  })
})
