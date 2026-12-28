import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/conversations/[id]/mode/route'
import type { Db } from '@/lib/db/client'
import { conversations } from '@/lib/db/schema'
import { updateSettings } from '@/lib/settings/repo'
import { fakeChatgercep, linkChatgercep, noAnswer } from '../helpers/chatgercep'
import { testDb } from '../helpers/db'
import { stubLogin } from '../helpers/env'
import { insertLead } from '../helpers/leads'

const session = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@/lib/db/client', async (original) => ({ ...(await original<typeof import('@/lib/db/client')>()), getDb: async () => session.db }))

let db: Db
let chatgercep: ReturnType<typeof fakeChatgercep>
beforeEach(() => {
  stubLogin()
  session.db = db = testDb()
  chatgercep = fakeChatgercep()
  linkChatgercep(db)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function chat(handledBy: 'chatgercep' | null, mode: 'ai' | 'human' = 'ai') {
  const lead = insertLead(db, { phoneE164: '+6281234500000' })
  return db.insert(conversations).values({ leadId: lead.id, handledBy, mode, waFromPhone: '+628111' }).returning().get().id
}
const switchTo = async (id: number, mode: string) => {
  const res = await POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify({ mode }) }), { params: Promise.resolve({ id: String(id) }) })
  return { status: res.status, json: await res.json() }
}
const mode = () => db.select().from(conversations).get()!.mode

describe('/api/conversations/[id]/mode', () => {
  it('pauses ChatGercep for a day on "Ambil Alih" and lets it go on after "Serahkan ke AI"', async () => {
    const id = chat('chatgercep')
    expect(await switchTo(id, 'human')).toEqual({ status: 200, json: { ok: true } })
    expect(mode()).toBe('human')
    expect(await switchTo(id, 'ai')).toEqual({ status: 200, json: { ok: true } })
    expect(mode()).toBe('ai')
    expect(chatgercep.requests.map((r) => r.body)).toEqual([
      { aksi: 'jeda', telepon: '6281234500000', menit: 1440 },
      { aksi: 'lanjut', telepon: '6281234500000' },
    ])
  })

  it('changes nothing and says why when ChatGercep cannot be told', async () => {
    const id = chat('chatgercep')
    chatgercep.routes.jeda = noAnswer
    expect(await switchTo(id, 'human')).toEqual({
      status: 502,
      json: { error: 'Chat belum diambil alih, ChatGercep tidak bisa dijeda: ChatGercep tidak bisa dihubungi' },
    })
    expect(mode()).toBe('ai')
    updateSettings(db, { chatgercep: null })
    expect(await switchTo(id, 'human')).toMatchObject({ status: 502, json: { error: expect.stringContaining('tidak terhubung') } })
    linkChatgercep(db, '628999')
    expect(await switchTo(id, 'human')).toMatchObject({ status: 502, json: { error: expect.stringContaining('nomor lain') } })
    expect(mode()).toBe('ai')
  })

  it('keeps a chat in human hands when it cannot be handed back', async () => {
    const id = chat('chatgercep', 'human')
    chatgercep.routes.lanjut = noAnswer
    expect((await switchTo(id, 'ai')).status).toBe(502)
    expect(mode()).toBe('human')
  })

  it('asks nobody in chats the AI here answers', async () => {
    const id = chat(null)
    expect((await switchTo(id, 'human')).status).toBe(200)
    expect(mode()).toBe('human')
    expect((await switchTo(id, 'bot')).status).toBe(400)
    expect(chatgercep.requests).toEqual([])
  })
})
