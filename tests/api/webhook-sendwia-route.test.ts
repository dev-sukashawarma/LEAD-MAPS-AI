import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/webhook/sendwia/[workspace]/route'
import { appUsers, conversations, jobs, messages } from '@/lib/db/schema'
import { encryptSecret } from '@/lib/email/secret'
import { updateSettings } from '@/lib/settings/repo'
import { workspaceDb, workspaceDbPath } from '@/lib/workspaces'
import { stubLogin, TEST_SECRET } from '../helpers/env'
import { insertLead } from '../helpers/leads'
import { sendwiaInbound, signSendwia } from '../helpers/sendwia'
import { linkWhatsApp } from '../helpers/wa'

let dir: string
const opened = globalThis as unknown as { __leadmapWorkspaceDbs?: Map<string, unknown> }

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'webhook-'))
  stubLogin()
  vi.stubEnv('DATABASE_PATH', path.join(dir, 'leadmap.db'))
  opened.__leadmapWorkspaceDbs = undefined
})
afterEach(() => {
  opened.__leadmapWorkspaceDbs = undefined
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

/** A workspace with a webhook and one chat it opened from its own number. */
function workspace(slug: string, secret: string) {
  const db = workspaceDb(slug)
  updateSettings(db, { sendwiaWebhook: { id: 'wbs_1', url: 'https://bot.example.com', secretEnc: encryptSecret(secret, TEST_SECRET) } })
  const account = linkWhatsApp(db, '+628111', null, { providerId: 'acc_1' })
  const lead = insertLead(db, { phoneE164: '+6281234500000' })
  const conv = db.insert(conversations).values({ leadId: lead.id, waAccountId: account.id, waFromPhone: '+628111', updatedAt: new Date() }).returning().get()
  db.insert(messages).values({ conversationId: conv.id, direction: 'out', author: 'template', body: 'Halo Kak', waMessageId: 'open', status: 'sent', createdAt: new Date() }).run()
  return { db, received: () => db.select().from(messages).where(eq(messages.direction, 'in')).all().map((m) => m.body) }
}

const event = (type = 'message.received', data: unknown = sendwiaInbound()) => JSON.stringify({ id: 'evt_1', type, created_at: '2026-10-19T06:00:00Z', data })

function deliver(slug: string, body: string, signature: string | null) {
  const req = new Request(`http://localhost/api/webhook/sendwia/${slug}`, { method: 'POST', body, headers: signature === null ? {} : { 'X-SendWia-Signature': signature } })
  return POST(req, { params: Promise.resolve({ workspace: slug }) })
}

describe('SendWia webhook route', () => {
  it('records a signed event once, however often it is delivered', async () => {
    const { db, received } = workspace('main', 'whsec_main')
    const body = event()
    for (let i = 0; i < 2; i++) {
      const res = await deliver('main', body, signSendwia(body, 'whsec_main'))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ success: true })
    }
    expect(received()).toEqual(['Halo, ini jual apa?'])
    expect(db.select().from(jobs).all()).toHaveLength(1)
  })

  it('refuses a missing or wrong signature and a body changed on the way', async () => {
    const { received } = workspace('main', 'whsec_main')
    const body = event()
    expect((await deliver('main', body, null)).status).toBe(401)
    expect((await deliver('main', body, signSendwia(body, 'whsec_other'))).status).toBe(401)
    expect((await deliver('main', body.replace('jual', 'beli'), signSendwia(body, 'whsec_main'))).status).toBe(401)
    expect(received()).toEqual([])
  })

  it.each(['tidak-ada', '../../luar', '__proto__'])('refuses the unknown workspace %s without creating a database', async (slug) => {
    workspace('main', 'whsec_main')
    const body = event()
    expect((await deliver(slug, body, signSendwia(body, 'whsec_main'))).status).toBe(401)
    expect(existsSync(workspaceDbPath(slug))).toBe(false)
    expect(existsSync(path.join(dir, 'workspaces'))).toBe(false)
  })

  it('refuses events for a workspace without a webhook', async () => {
    workspaceDb('main')
    const body = event()
    expect((await deliver('main', body, signSendwia(body, ''))).status).toBe(401)
  })

  it('keeps workspaces apart: each has its own secret and chats', async () => {
    const main = workspace('main', 'whsec_main')
    main.db.insert(appUsers).values({ username: 'budi', passwordHash: 'x', workspace: 'budi' }).run()
    const budi = workspace('budi', 'whsec_budi')
    const body = event()
    expect((await deliver('budi', body, signSendwia(body, 'whsec_main'))).status).toBe(401)
    expect((await deliver('budi', body, signSendwia(body, 'whsec_budi'))).status).toBe(200)
    expect(budi.received()).toHaveLength(1)
    expect(main.received()).toHaveLength(0)
  })

  it('updates delivery statuses', async () => {
    const { db } = workspace('main', 'whsec_main')
    const body = event('message.status', { message_id: 'open', status: 'read', error: null })
    await deliver('main', body, signSendwia(body, 'whsec_main'))
    expect(db.select().from(messages).get()!.status).toBe('read')
  })

  it('accepts events it has no use for, so SendWia stops repeating them, but not broken JSON', async () => {
    workspace('main', 'whsec_main')
    for (const body of [event('contact.opted_in', { phone: '62' }), 'null']) expect((await deliver('main', body, signSendwia(body, 'whsec_main'))).status).toBe(200)
    expect((await deliver('main', '{', signSendwia('{', 'whsec_main'))).status).toBe(400)
  })
})
