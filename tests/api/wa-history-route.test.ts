import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/wa-history/route'
import { campaigns, conversations, messages, outbox } from '@/lib/db/schema'
import type { Db } from '@/lib/db/client'
import { workspaceDb } from '@/lib/workspaces'
import { stubLogin } from '../helpers/env'
import { insertLead } from '../helpers/leads'
import { linkWhatsApp } from '../helpers/wa'

const KEY = 'kunci-riwayat-untuk-tes-0123456789'
const SHOP = '+628212638792'
const T0 = Date.parse('2026-12-29T06:00:00Z')
let dir: string
const opened = globalThis as unknown as { __leadmapWorkspaceDbs?: Map<string, unknown> }

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'history-'))
  stubLogin()
  vi.stubEnv('DATABASE_PATH', path.join(dir, 'leadmap.db'))
  vi.stubEnv('WA_HISTORY_KEY', KEY)
  opened.__leadmapWorkspaceDbs = undefined
})
afterEach(() => {
  // Windows keeps an open database file from being deleted.
  for (const db of opened.__leadmapWorkspaceDbs?.values() ?? []) (db as Db & { $client: { close(): void } }).$client.close()
  opened.__leadmapWorkspaceDbs = undefined
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

const get = async (search = '', key: string | null = KEY) => {
  const res = GET(new Request(`http://localhost/api/wa-history${search}`, { headers: key === null ? {} : { Authorization: `Bearer ${key}` } }))
  return { status: res.status, body: await res.json() }
}

type Line = { author: 'template' | 'lead' | 'chatgercep'; body: string; at?: number; status?: 'sent' | 'delivered' | 'read' }

/** A lead that got an opener at T0, and what was said after it (minutes later). */
function chat(db: Db, name: string, lines: Line[], { from = SHOP, minute = 0 } = {}) {
  const lead = insertLead(db, { name, phoneE164: `+62813${String(minute).padStart(8, '0')}` })
  const campaign = db.insert(campaigns).values({ name: 'Batch', templateName: 't', templateLang: 'id', variableMap: [{ field: 'name' }, { text: 'Robot Penjaga Review Google' }, { text: 'manfaat' }] }).returning().get()
  db.insert(outbox).values({ campaignId: campaign.id, leadId: lead.id, status: 'sent', sendAfter: new Date(T0), sentAt: new Date(T0) }).run()
  const conv = db.insert(conversations).values({ leadId: lead.id, waFromPhone: from, updatedAt: new Date(T0 + minute * 60_000) }).returning().get()
  for (const l of lines) {
    db.insert(messages).values({ conversationId: conv.id, direction: l.author === 'lead' ? 'in' : 'out', author: l.author, body: l.body, status: l.status ?? null, createdAt: new Date(T0 + (l.at ?? 0) * 60_000) }).run()
  }
  return conv.id
}

describe('chat history for the shop', () => {
  it('does not exist without a key on the server and refuses a wrong one', async () => {
    expect((await get('', null)).status).toBe(401)
    expect((await get('', `${KEY}x`)).status).toBe(401)
    vi.stubEnv('WA_HISTORY_KEY', 'pendek')
    expect((await get('', 'pendek')).status).toBe(404)
    vi.stubEnv('WA_HISTORY_KEY', '')
    expect((await get()).status).toBe(404)
  })

  it('lists chats of the connected number, newest first, with what became of the opener', async () => {
    const db = workspaceDb('main')
    linkWhatsApp(db, SHOP)
    linkWhatsApp(db, '+6282325031683', null, { status: 'disconnected' })
    chat(db, 'Baru sampai', [{ author: 'template', body: 'Halo', status: 'delivered' }], { minute: 1 })
    chat(db, 'Sudah dibaca', [{ author: 'template', body: 'Halo', status: 'read' }], { minute: 2 })
    chat(db, 'Membalas', [
      { author: 'template', body: 'Halo', status: 'sent' },
      { author: 'lead', body: 'boleh', at: 3 },
      { author: 'chatgercep', body: 'Aku jelasin ya', at: 4 },
    ], { minute: 4 })
    chat(db, 'Nomor lama', [{ author: 'template', body: 'Halo' }], { from: '+6282325031683', minute: 9 })
    chat(workspaceDb('lain'), 'Bisnis lain', [{ author: 'template', body: 'Halo' }], { minute: 9 })

    const { body } = await get()
    expect(body.chats.map((c: { name: string }) => c.name)).toEqual(['Membalas', 'Sudah dibaca', 'Baru sampai'])
    expect(body.totals).toEqual({ sent: 3, delivered: 3, read: 2, replied: 1 })
    expect(body.chats[0]).toMatchObject({ replied: true, product: 'Robot Penjaga Review Google', sentAt: T0 / 1000, test: false, last: { author: 'chatgercep', text: 'Aku jelasin ya' } })

    const replied = (await get('?filter=replied')).body
    expect([replied.total, replied.chats.length]).toEqual([1, 1])
    const second = (await get('?limit=2&page=2')).body
    expect([second.total, second.chats[0].name]).toEqual([3, 'Baru sampai'])
  })

  it('shows one chat in the order it was said, without an unfilled echo of the opener', async () => {
    const db = workspaceDb('main')
    linkWhatsApp(db, SHOP)
    const id = chat(db, 'Lead', [
      { author: 'template', body: 'Halo *Toko*', status: 'read' },
      { author: 'chatgercep', body: 'Jawaban', at: 2 },
      { author: 'lead', body: 'keunggulannya apa?', at: 1 },
      { author: 'chatgercep', body: 'Halo *{{var1}}*' },
    ])
    const { body } = await get(`?id=${id}`)
    expect(body.messages.map((m: { text: string }) => m.text)).toEqual(['Halo *Toko*', 'keunggulannya apa?', 'Jawaban'])
    expect(body.more).toBe(false)
    const old = chat(db, 'Nomor lama', [{ author: 'template', body: 'Halo' }], { from: '+6282325031683', minute: 5 })
    expect((await get(`?id=${old}`)).status).toBe(404)
    expect((await get('?id=abc')).status).toBe(400)
  })

  it('is empty when no number is connected', async () => {
    chat(workspaceDb('main'), 'Lead', [{ author: 'template', body: 'Halo' }])
    expect((await get()).body).toMatchObject({ total: 0, chats: [] })
  })

  it('stays quick with 20,000 chats', async () => {
    const db = workspaceDb('main')
    linkWhatsApp(db, SHOP)
    const c = db.insert(campaigns).values({ name: 'B', templateName: 't', templateLang: 'id', variableMap: [] }).returning().get()
    db.run(`with recursive n(i) as (select 1 union all select i + 1 from n where i < 20000) insert into leads (place_id, name, country, phone_e164, created_at) select 'p' || i, 'L' || i, 'ID', '+62899' || i, ${T0} from n`)
    db.run(`insert into outbox (campaign_id, lead_id, status, send_after, sent_at) select ${c.id}, id, 'sent', ${T0}, ${T0} from leads`)
    db.run(`insert into conversations (lead_id, wa_from_phone, updated_at) select id, '${SHOP}', ${T0} + id from leads`)
    for (const [d, a] of [['out', 'template'], ['in', 'lead'], ['out', 'chatgercep']]) {
      db.run(`insert into messages (conversation_id, direction, author, body, status, created_at) select id, '${d}', '${a}', 'halo', 'read', ${T0} + 1 from conversations`)
    }
    const t = performance.now()
    const { body } = await get()
    const ms = performance.now() - t
    console.log(`list of 20,000 chats: ${ms.toFixed(0)} ms, ${JSON.stringify(body).length} bytes`)
    expect(body.totals.replied).toBe(20_000)
    expect(ms).toBeLessThan(1500)
  })
})
