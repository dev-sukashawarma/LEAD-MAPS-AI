import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { expect, it } from 'vitest'
import { listConversations } from '@/lib/conversations/repo'
import { createDb, type Db } from '@/lib/db/client'
import { conversations, outbox } from '@/lib/db/schema'

const FOLDER = path.join(process.cwd(), 'drizzle')
const T = Date.parse('2026-12-01T03:00:00Z')

it('migration 0020 leaves every chat and opener of a database in use with the AI here', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'migration-'))
  const file = path.join(dir, 'leadmap.db')
  const old = new Database(file)
  const journal = JSON.parse(readFileSync(path.join(FOLDER, 'meta/_journal.json'), 'utf8')) as { entries: { idx: number; tag: string; when: number }[] }
  const before = journal.entries.filter((e) => e.idx < 20)
  for (const { tag } of before) old.exec(readFileSync(path.join(FOLDER, `${tag}.sql`), 'utf8'))
  old.exec('CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)')
  old.prepare('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)').run('0019', before.at(-1)!.when)
  old.exec(`
    INSERT INTO leads (id, place_id, name, country, phone_e164, wa_status, created_at) VALUES (1, 'p1', 'Toko Satu', 'ID', '+6281000001', 'contacted', ${T});
    INSERT INTO campaigns (id, name, template_name, template_lang, variable_map, status, created_at) VALUES (1, 'Chat AI', 'x', 'id', '[]', 'running', ${T});
    INSERT INTO outbox (id, campaign_id, lead_id, status, send_after) VALUES (1, 1, 1, 'sent', ${T});
    INSERT INTO conversations (id, lead_id, updated_at) VALUES (1, 1, ${T});
    INSERT INTO messages (id, conversation_id, direction, author, body, created_at) VALUES (1, 1, 'in', 'lead', 'Berapa?', ${T});
  `)
  old.close()

  // Every entry must be newer than the last one, or drizzle skips it.
  expect(journal.entries.map((e) => e.when)).toEqual(journal.entries.map((e) => e.when).toSorted((a, b) => a - b))
  const db = createDb(file)
  const raw = (db as Db & { $client: Database.Database }).$client
  try {
    expect(db.select().from(outbox).get()).toMatchObject({ status: 'sent', handoffId: null, handoffState: null })
    expect(db.select().from(conversations).get()!.handledBy).toBeNull()
    expect(listConversations(db, new Date(T))).toMatchObject([{ lastMessage: 'Berapa?', handledBy: null }])
    // Looked at on every round of the worker: must not read the whole queue.
    const plan = raw.prepare("EXPLAIN QUERY PLAN SELECT id FROM outbox WHERE handoff_state IN (?, ?) ORDER BY id LIMIT 5").all('confirm', 'cancel') as { detail: string }[]
    expect(plan[0].detail).toContain('outbox_handoff')
  } finally {
    raw.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
