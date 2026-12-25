import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listEligibleLeads } from '@/lib/campaigns/repo'
import { createDb, type Db } from '@/lib/db/client'
import { campaigns, conversations, leads, messages, outbox, waAccounts } from '@/lib/db/schema'
import { getOutreachStatus } from '@/lib/outreach/queue'
import { syncAccounts } from '@/lib/sendwia/sync'
import { startBatch } from '../helpers/outreach'
import { fakeSendwia, sendwiaAccount } from '../helpers/sendwia'

const FOLDER = path.join(process.cwd(), 'drizzle')
const T = Date.parse('2026-12-01T03:00:00Z')

let dir: string
let db: Db
/** The connection under drizzle, for what it has no query for. */
const raw = () => (db as Db & { $client: Database.Database }).$client

/** A database as the last version with QR numbers left it: migrations 0000 to 0017 and some use. */
function oldDatabase(file: string) {
  const sqlite = new Database(file)
  sqlite.pragma('foreign_keys = ON')
  const journal = JSON.parse(readFileSync(path.join(FOLDER, 'meta/_journal.json'), 'utf8')) as { entries: { idx: number; tag: string; when: number }[] }
  const before = journal.entries.filter((e) => e.idx < 18)
  expect(before).toHaveLength(18)
  for (const { tag } of before) sqlite.exec(readFileSync(path.join(FOLDER, `${tag}.sql`), 'utf8'))
  // What drizzle remembers, so that opening the database runs only the new migration.
  sqlite.exec('CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)')
  sqlite.prepare('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)').run('0017', before.at(-1)!.when)

  sqlite.exec(`
    INSERT INTO wa_accounts (id, label, session_dir, phone, status, qr, pairing_code, command, error, next_allowed_at, created_at) VALUES
      (1, 'CS 1', 'wa-session', '+628111', 'connected', NULL, NULL, NULL, 'lama', ${T}, ${T}),
      (2, NULL, 'wa-session-2', NULL, 'qr', 'qr-data', 'ABCD1234', 'login', NULL, NULL, ${T}),
      (3, NULL, 'wa-session-3', NULL, 'connecting', NULL, NULL, NULL, NULL, NULL, ${T}),
      (4, NULL, 'wa-session-4', NULL, 'disconnected', NULL, NULL, NULL, NULL, NULL, ${T});
    INSERT INTO leads (id, place_id, name, country, phone_e164, wa_status, created_at) VALUES
      (1, 'p1', 'Toko Satu', 'ID', '+6281000001', 'contacted', ${T}),
      (2, 'p2', 'Toko Dua', 'ID', '+6281000002', 'queued', ${T}),
      (3, 'p3', 'Toko Tiga', 'ID', '+6281000003', 'contacted', ${T}),
      (4, 'p4', 'Toko Empat', 'ID', '+6281000004', 'invalid', ${T});
    INSERT INTO campaigns (id, name, template_name, template_lang, variable_map, instructions, status, created_at) VALUES
      (1, 'Chat AI', 'ai_opener', 'auto', '[]', 'Saya Dimas', 'running', ${T}),
      (2, 'Chat AI 2', 'ai_opener', 'auto', '[]', NULL, 'paused', ${T});
    INSERT INTO outbox (id, campaign_id, lead_id, status, send_after, wa_message_id, sent_at, wa_account_id) VALUES
      (1, 1, 1, 'sent', ${T}, 'm1', ${T}, 1),
      (2, 1, 2, 'pending', ${T}, NULL, NULL, 1),
      (3, 2, 3, 'sent', ${T}, 'm3', ${T}, 3),
      (4, 2, 4, 'failed', ${T}, NULL, NULL, NULL);
    INSERT INTO conversations (id, lead_id, mode, last_inbound_at, updated_at, wa_account_id, wa_from_phone) VALUES
      (1, 1, 'human', ${T}, ${T}, 1, '+628111'),
      (2, 3, 'ai', NULL, ${T}, 4, NULL);
    INSERT INTO messages (id, conversation_id, direction, author, body, wa_message_id, status, created_at) VALUES
      (1, 1, 'out', 'ai', 'Halo Kak', 'm1', 'sent', ${T}),
      (2, 1, 'in', 'lead', 'Berapa?', 'm2', NULL, ${T}),
      (3, 1, 'out', 'human', 'Belum terkirim', NULL, 'pending', ${T}),
      (4, 2, 'out', 'ai', 'Halo', 'm3', 'sent', ${T});
  `)
  sqlite.close()
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'migration-'))
  const file = path.join(dir, 'leadmap.db')
  oldDatabase(file)
  db = createDb(file)
})
afterEach(() => {
  raw().close()
  rmSync(dir, { recursive: true, force: true })
})

describe('migration 0018 on a database in use', () => {
  it('keeps every chat with its messages and number', () => {
    expect(db.select().from(conversations).all()).toMatchObject([
      { id: 1, leadId: 1, mode: 'human', waAccountId: 1, waFromPhone: '+628111', lastInboundAt: new Date(T) },
      { id: 2, leadId: 3, waAccountId: 4 },
    ])
    expect(db.select().from(messages).all().map((m) => [m.conversationId, m.body, m.status])).toEqual([
      [1, 'Halo Kak', 'sent'],
      [1, 'Berapa?', null],
      // The old worker sent these; nobody will now, so it must not look as if it is still on its way.
      [1, 'Belum terkirim', 'failed'],
      [2, 'Halo', 'sent'],
    ])
    expect(raw().pragma('foreign_key_check')).toEqual([])
  })

  it('disconnects the old numbers and drops empty rows nothing refers to', () => {
    expect(db.select().from(waAccounts).all()).toMatchObject([
      { id: 1, label: 'CS 1', phone: '+628111', status: 'disconnected', providerId: null, error: null, nextAllowedAt: null },
      { id: 3, phone: null, status: 'disconnected' }, // sent a first message
      { id: 4, phone: null, status: 'disconnected' }, // has a chat
    ])
    const columns = (raw().pragma('table_info(wa_accounts)') as { name: string }[]).map((c) => c.name)
    expect(columns.sort()).toEqual(['created_at', 'error', 'id', 'label', 'link_command', 'link_error', 'link_qr', 'link_seen_at', 'link_status', 'next_allowed_at', 'phone', 'provider_id', 'status'])
  })

  it('gives queued leads back, so they can be chosen again with a template', () => {
    expect(db.select().from(leads).all().map((l) => l.waStatus)).toEqual(['contacted', 'new', 'contacted', 'invalid'])
    expect(db.select().from(outbox).all().map((o) => [o.leadId, o.status])).toEqual([
      [1, 'sent'],
      [3, 'sent'],
      [4, 'failed'],
    ])
    expect(db.select().from(campaigns).all()).toMatchObject([
      { status: 'done', template: null, instructions: 'Saya Dimas' },
      { status: 'done', template: null },
    ])
    expect(getOutreachStatus(db).pending).toBe(0)
    expect(listEligibleLeads(db).map((l) => l.id)).toEqual([2])
    expect(startBatch(db, [2])).toMatchObject({ queued: 1 })
  })

  it('lets the same phone go on as an official number, with its chats', async () => {
    const s = fakeSendwia({ 'GET /accounts': { data: [sendwiaAccount({ id: 'acc_9', phone_number: '628111' })] } })
    await syncAccounts(db, s.api)
    expect(db.select().from(waAccounts).all()[0]).toMatchObject({ id: 1, providerId: 'acc_9', label: 'CS 1', status: 'connected' })
  })

  it('allows a SendWia number only once, and any number without one', () => {
    db.insert(waAccounts).values([{ phone: '+1' }, { phone: '+2' }, { providerId: 'acc_x' }]).run()
    expect(() => db.insert(waAccounts).values({ providerId: 'acc_x' }).run()).toThrow()
  })
})
