import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { Db } from '@/lib/db/client'
import { conversations, jobs, messages } from '@/lib/db/schema'
import { accountLookup, pollInbound, pollStatuses, syncAccounts } from '@/lib/sendwia/sync'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { listWaAccounts, updateWaAccount } from '@/lib/wa-accounts/repo'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'
import { fakeSendwia, networkError, sendwiaAccount, sendwiaInbound } from '../helpers/sendwia'
import { linkWhatsApp } from '../helpers/wa'

const NOW = new Date('2026-10-19T07:00:00Z')
const MINUTE = 60_000
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE)

/** A chat this app opened with `phone` from our number. */
function openChat(db: Db, account: { id: number; phone: string | null }, phone = '+6281234500000') {
  const lead = insertLead(db, { phoneE164: phone })
  const conv = db.insert(conversations).values({ leadId: lead.id, waAccountId: account.id, waFromPhone: account.phone, updatedAt: ago(60) }).returning().get()
  db.insert(messages).values({ conversationId: conv.id, direction: 'out', author: 'template', body: 'Halo Kak', waMessageId: `open-${lead.id}`, status: 'sent', createdAt: ago(60) }).run()
  return conv
}

describe('syncAccounts', () => {
  it('brings in official numbers only, with their state at SendWia and Meta', async () => {
    const db = testDb()
    const s = fakeSendwia({
      'GET /accounts': {
        data: [
          sendwiaAccount({ id: 'acc_a', name: '  CS 1 ', phone_number: '628111' }),
          sendwiaAccount({ id: 'acc_qr', gateway: 'unofficial', phone_number: '628222' }),
          sendwiaAccount({ id: 'acc_b', name: null, phone_number: '+62 833', status: 'disconnected' }),
          sendwiaAccount({ id: 'acc_c', name: 'CS 3', phone_number: null, meta_status: 'FLAGGED' }),
        ],
      },
    })
    expect(await syncAccounts(db, s.api)).toBe(3)
    expect(listWaAccounts(db)).toMatchObject([
      { providerId: 'acc_a', label: 'CS 1', phone: '+628111', status: 'connected', error: null },
      { providerId: 'acc_b', label: null, phone: '+62833', status: 'disconnected', error: 'Tidak terhubung di SendWia (disconnected)' },
      { providerId: 'acc_c', label: 'CS 3', phone: null, status: 'connected', error: 'Status di Meta: FLAGGED' },
    ])
    expect(accountLookup(db)('acc_a')).toBe(listWaAccounts(db)[0].id)
    expect(accountLookup(db)('acc_qr')).toBeUndefined()
  })

  it('updates a known number and keeps the name given in this app', async () => {
    const db = testDb()
    const s = fakeSendwia()
    await syncAccounts(db, s.api)
    const [row] = listWaAccounts(db)
    updateWaAccount(db, row.id, { label: 'Toko Pusat', nextAllowedAt: NOW })
    s.routes['GET /accounts'] = { data: [sendwiaAccount({ status: 'disconnected', name: 'Lain' })] }
    await syncAccounts(db, s.api)
    expect(listWaAccounts(db)).toMatchObject([{ id: row.id, label: 'Toko Pusat', status: 'disconnected', nextAllowedAt: NOW }])
  })

  it('adopts a number from the old QR login by its phone, so its chats go on', async () => {
    const db = testDb()
    const old = linkWhatsApp(db, '+62 857-1705-4445', 'CS lama', { providerId: null, status: 'disconnected' })
    const other = linkWhatsApp(db, '+628999', null, { providerId: null, status: 'disconnected' })
    await syncAccounts(db, fakeSendwia().api)
    expect(listWaAccounts(db)).toMatchObject([
      { id: old.id, providerId: 'acc_1', label: 'CS lama', phone: '+6285717054445', status: 'connected' },
      { id: other.id, providerId: null, status: 'disconnected' },
    ])
  })

  it('disconnects a number that left the account, and takes it back when it returns', async () => {
    const db = testDb()
    const s = fakeSendwia()
    await syncAccounts(db, s.api)
    s.routes['GET /accounts'] = { data: [] }
    expect(await syncAccounts(db, s.api)).toBe(0)
    expect(listWaAccounts(db)).toMatchObject([{ status: 'disconnected', error: expect.stringContaining('tidak ada lagi') }])
    s.routes['GET /accounts'] = { data: [sendwiaAccount()] }
    await syncAccounts(db, s.api)
    expect(listWaAccounts(db)).toMatchObject([{ status: 'connected', error: null }])
  })

  it('keeps the row of a number that comes back under a new SendWia id', async () => {
    const db = testDb()
    const s = fakeSendwia()
    await syncAccounts(db, s.api)
    const [before] = listWaAccounts(db)
    s.routes['GET /accounts'] = { data: [sendwiaAccount({ id: 'acc_new' })] }
    await syncAccounts(db, s.api)
    expect(listWaAccounts(db)).toMatchObject([{ id: before.id, providerId: 'acc_new', status: 'connected' }])
  })

  it('changes nothing when SendWia cannot be reached', async () => {
    const db = testDb()
    linkWhatsApp(db)
    const s = fakeSendwia({ 'GET /accounts': () => Promise.reject(networkError()) })
    await expect(syncAccounts(db, s.api)).rejects.toThrow()
    expect(listWaAccounts(db)).toMatchObject([{ status: 'connected' }])
  })
})

describe('pollInbound', () => {
  function setup(since: Date | null = ago(30)) {
    const db = testDb()
    const account = linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' })
    const conv = openChat(db, account)
    updateSettings(db, { sendwiaInboundSince: since?.getTime() ?? null })
    const received = () => db.select().from(messages).where(eq(messages.direction, 'in')).all().map((m) => m.waMessageId)
    return { db, account, conv, received, since: () => getSettings(db).sendwiaInboundSince }
  }
  const at = (id: string, minutes: number, over = {}) => sendwiaInbound({ message_id: id, text: `pesan ${id}`, received_at: ago(minutes).toISOString(), ...over })

  /** SendWia's list, newest first, a few per page. */
  function pages(...list: ReturnType<typeof at>[][]) {
    return fakeSendwia({
      'GET /messages/inbound': (req) => {
        const i = Number(req.query.cursor ?? 0)
        return { data: list[i] ?? [], has_more: i + 1 < list.length, next_cursor: i + 1 < list.length ? String(i + 1) : null }
      },
    })
  }

  it('records new messages oldest first and remembers how far it read', async () => {
    const { db, received, since } = setup()
    const s = pages([at('c', 1), at('b', 2)], [at('a', 3)])
    expect(await pollInbound(db, s.api, NOW)).toBe(3)
    expect(received()).toEqual(['a', 'b', 'c'])
    expect(db.select().from(jobs).all()).toHaveLength(3)
    expect(db.select().from(conversations).get()!.lastInboundAt).toEqual(ago(1))
    expect(since()).toBe(ago(1).getTime())
  })

  it('stops paging once it reaches messages it has already read', async () => {
    const { db, received } = setup(ago(30))
    // The list goes back 10 minutes further than the last look: 40 minutes ago is where it ends.
    const s = pages([at('new', 5), at('late', 35)], [at('edge', 39), at('old', 41)], [at('older', 60)])
    await pollInbound(db, s.api, NOW)
    expect(s.requests.map((r) => r.query.cursor)).toEqual([undefined, '1'])
    expect(received()).toEqual(['edge', 'late', 'new'])
  })

  it('ignores messages it meets again in the overlap', async () => {
    const { db, received, since } = setup()
    const s = pages([at('a', 1)])
    expect(await pollInbound(db, s.api, NOW)).toBe(1)
    expect(await pollInbound(db, s.api, NOW)).toBe(0)
    expect(received()).toEqual(['a'])
    expect(db.select().from(jobs).all()).toHaveLength(1)
    expect(since()).toBe(ago(1).getTime())
  })

  it('skips groups, unofficial numbers and people this app never wrote to', async () => {
    const { db, received } = setup()
    const s = pages([at('group', 1, { chat_type: 'group' }), at('qr', 1, { account_id: 'acc_qr' }), at('stranger', 1, { from: '62899' })])
    expect(await pollInbound(db, s.api, NOW)).toBe(0)
    expect(received()).toEqual([])
  })

  it('starts from now when it never looked before, and never moves back', async () => {
    const first = setup(null)
    await pollInbound(first.db, pages([at('ancient', 600)]).api, NOW)
    expect(first.received()).toEqual([])
    expect(first.since()).toBe(NOW.getTime())

    const quiet = setup(ago(30))
    await pollInbound(quiet.db, pages([]).api, NOW)
    expect(quiet.since()).toBe(ago(30).getTime())
  })

  it('reads the same stretch again when a page fails', async () => {
    const { db, received, since } = setup()
    const s = pages([at('b', 1)], [at('a', 2)])
    const working = s.routes['GET /messages/inbound'] as (req: unknown) => Record<string, unknown>
    s.routes['GET /messages/inbound'] = (req) => (req.query.cursor ? Promise.reject(networkError()) : working(req))
    await expect(pollInbound(db, s.api, NOW)).rejects.toThrow()
    expect(received()).toEqual([])
    expect(since()).toBe(ago(30).getTime())
    s.routes['GET /messages/inbound'] = working
    await pollInbound(db, s.api, NOW)
    expect(received()).toEqual(['a', 'b'])
  })
})

describe('pollStatuses', () => {
  it('looks up messages that were only accepted so far, from the oldest of the last day on', async () => {
    const db = testDb()
    const account = linkWhatsApp(db)
    const one = openChat(db, account)
    const two = openChat(db, account, '+6281234500001')
    db.update(messages).set({ createdAt: ago(30) }).where(eq(messages.conversationId, two.id)).run()
    const [w1, w2] = db.select().from(messages).all().map((m) => m.waMessageId!)
    const s = fakeSendwia({
      'GET /messages': (req) =>
        req.query.cursor
          ? { data: [{ message_id: w1, status: 'failed', error: { message: 'Nomor salah', provider_code: 131026 } }], has_more: false }
          : { data: [{ message_id: w2, status: 'read', error: null }, { message_id: 'someone-else', status: 'read' }], has_more: true, next_cursor: 'msg_1' },
    })

    expect(await pollStatuses(db, s.api, NOW)).toBe(2)
    expect(s.requests.map((r) => r.query.created_after)).toEqual([ago(65).toISOString(), ago(65).toISOString()])
    const status = (id: number) => db.select().from(messages).where(eq(messages.conversationId, id)).get()!.status
    expect([status(one.id), status(two.id)]).toEqual(['failed', 'read'])
  })

  it('asks nothing when every recent message has its result', async () => {
    const db = testDb()
    const conv = openChat(db, linkWhatsApp(db))
    const s = fakeSendwia()
    db.update(messages).set({ status: 'delivered' }).run()
    expect(await pollStatuses(db, s.api, NOW)).toBe(0)
    db.update(messages).set({ status: 'sent', createdAt: ago(25 * 60) }).where(eq(messages.conversationId, conv.id)).run()
    expect(await pollStatuses(db, s.api, NOW)).toBe(0)
    expect(s.requests).toHaveLength(0)
  })
})
