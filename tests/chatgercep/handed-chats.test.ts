import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiResponder } from '@/lib/ai/responder'
import { pendingHumanAlerts, processHumanAlerts } from '@/lib/alerts/human'
import { getConversationDetail, listConversations, sendManualReply, setConversationMode } from '@/lib/conversations/repo'
import type { Db } from '@/lib/db/client'
import { conversations, jobs, leads, messages, optOuts } from '@/lib/db/schema'
import { processAiJobs, recoverUnansweredChats } from '@/lib/inbound/ai-jobs'
import { watchHandedChats } from '@/lib/inbound/handed-chats'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { readLeadPhotos } from '@/lib/inbound/photos'
import { processOutbox } from '@/lib/queue/outbox'
import { updateSettings } from '@/lib/settings/repo'
import { formatForTelegram } from '@/lib/telegram/monitor'
import type { TelegramClient } from '@/lib/telegram/client'
import { tick } from '@/worker/tick'
import { fakeChatgercep, linkChatgercep, noAnswer, refusal } from '../helpers/chatgercep'
import { testDb } from '../helpers/db'
import { stubLogin } from '../helpers/env'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'
import { startBatch } from '../helpers/outreach'
import { linkWhatsApp } from '../helpers/wa'

const NOW = new Date('2026-10-19T06:00:00Z')
const after = (seconds: number) => new Date(NOW.getTime() + seconds * 1000)
const PHONE = '6281234500000'

beforeEach(() => {
  stubLogin()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const never: AiResponder = {
  respond: async () => {
    throw new Error('the AI must not be asked')
  },
  readImage: async () => {
    throw new Error('the AI must not be asked')
  },
}

/** A chat that was opened with a template and handed over to ChatGercep. */
async function handed(routes: Parameters<typeof fakeChatgercep>[0] = {}) {
  const db = testDb()
  const account = linkWhatsApp(db, '+628111')
  linkChatgercep(db)
  const lead = insertLead(db, { name: 'Bengkel Jaya', phoneE164: `+${PHONE}` })
  startBatch(db, [lead.id], NOW, { images: ['/api/media/uploads/promo.jpg'], instructions: 'Tawarkan robot review.' })
  const chatgercep = fakeChatgercep(routes)
  await processOutbox(db, { ...fakeWa().client, sendTemplate: async () => ({ messageId: 'wamid.opener' }) }, NOW)
  const wa = fakeWa()
  chatgercep.requests.length = 0
  let n = 0
  /** The lead writes at `at`; this app hears of it at `heard`. */
  const says = (body: string, at: Date, heard = at, extra: { mediaUrl?: string } = {}) =>
    handleWaEvents(db, [{ kind: 'message', from: PHONE, waMessageId: `in${++n}`, body, timestamp: at.getTime(), accountId: account.id, ...extra }], heard)
  /** ChatGercep answers from the linked device; SendWia reports it as typed on the phone. */
  const answers = (body: string, at: Date, heard = at) =>
    handleWaEvents(db, [{ kind: 'own_message', to: PHONE, waMessageId: `own${++n}`, body, timestamp: at.getTime(), accountId: account.id }], heard)
  const id = db.select().from(conversations).get()!.id
  const chat = () => db.select().from(conversations).get()!
  const listed = (at: Date) => listConversations(db, at)[0]
  const pending = () => db.select().from(jobs).where(eq(jobs.status, 'pending')).all()
  return { db, lead, account, chatgercep, wa, says, answers, id, chat, listed, pending }
}

function fakeTelegram() {
  const sent: string[] = []
  const client: TelegramClient = { getMe: async () => ({ username: 'bot' }), getUpdates: async () => [], sendMessage: async (_id, html) => void sent.push(html) }
  return { client, sent }
}

/** One round of the worker, with an AI that must not be used. */
const work = (db: Db, wa: ReturnType<typeof fakeWa>, at: Date, extra: Partial<Parameters<typeof tick>[0]> = {}) =>
  tick({ db, places: { textSearch: async () => ({}) }, loadCities: () => [], wa: wa.client, ai: never, now: () => at, ...extra })

describe('a chat ChatGercep answers', () => {
  it('gets no message from this app, whatever the lead writes or asks for', async () => {
    const t = await handed()
    await t.says('boleh', after(10))
    await t.says('kirim fotonya dong', after(20))
    await t.says('[Foto]', after(30), after(30), { mediaUrl: 'https://media.sendwia.com/a.jpg' })
    // Long enough for the delay before an answer, the recovery round and the 5 minutes.
    for (const s of [40, 60, 400, 800, 1200, 3600]) await work(t.db, t.wa, after(s))
    expect(t.wa.calls).toEqual([])
    expect(t.db.select().from(messages).where(eq(messages.direction, 'out')).all()).toMatchObject([{ author: 'template' }])
  })

  it('is left alone by each part of the AI on its own', async () => {
    const t = await handed()
    await t.says('[Foto]', after(10), after(10), { mediaUrl: 'https://media.sendwia.com/a.jpg' })
    const download = vi.fn(async () => Buffer.from(''))
    expect(await readLeadPhotos(t.db, never, after(20), download)).toBe(0)
    expect(download).not.toHaveBeenCalled()
    expect(await processAiJobs(t.db, t.wa.client, never, after(60))).toEqual({ processed: 0 })
    expect(t.pending()).toHaveLength(1)
    t.db.update(jobs).set({ status: 'done' }).run()
    t.db.update(conversations).set({ needsHuman: true }).run()
    expect(recoverUnansweredChats(t.db, after(600))).toBe(0)
    expect(t.chat().needsHuman).toBe(true)
  })

  it('shows the answers SendWia reports as ChatGercep, not as typed by the owner', async () => {
    const t = await handed()
    await t.says('boleh', after(10))
    await t.answers('Robotnya membalas ulasan Google otomatis Kak', after(20), after(30))
    const answer = getConversationDetail(t.db, t.id, after(40))!.messages.at(-1)!
    expect(answer).toMatchObject({ author: 'chatgercep', direction: 'out', status: 'sent' })
    expect(formatForTelegram({ ...answer, leadName: 'Bengkel Jaya', phone: null, needsHuman: false })).toContain('🤖 <b>ChatGercep → Bengkel Jaya</b>')
    watchHandedChats(t.db, after(40))
    expect(t.pending()).toEqual([])
    expect(t.listed(after(3600))).toMatchObject({ needsReply: false, needsHuman: false, handledBy: 'chatgercep' })
  })

  it('records an opt-out by keyword at once, without a goodbye, an AI key or a connected number', async () => {
    const t = await handed()
    await t.says('stop', after(10))
    expect(t.db.select().from(optOuts).all()).toMatchObject([{ phoneE164: `+${PHONE}`, reason: 'keyword' }])
    expect(t.db.select().from(leads).get()).toMatchObject({ status: 'opted_out', intent: 'opt_out' })
    await tick({ db: t.db, places: { textSearch: async () => ({}) }, loadCities: () => [], now: () => after(400) })
    await work(t.db, t.wa, after(800))
    expect(t.wa.calls).toEqual([])
    expect(t.listed(after(800)).needsReply).toBe(false)
    // What they write afterwards alarms nobody either.
    await t.says('halo?', after(900))
    await work(t.db, t.wa, after(1300))
    expect(t.chat().needsHuman).toBe(false)
    expect(t.pending()).toEqual([])
  })
})

describe('a lead ChatGercep leaves waiting', () => {
  it('counts as waiting for five minutes, then needs a person', async () => {
    const t = await handed()
    await t.says('boleh', after(0))
    for (const s of [1, 299]) {
      expect(watchHandedChats(t.db, after(s))).toBe(0)
      expect(t.listed(after(s)).needsReply).toBe(false)
      expect(getConversationDetail(t.db, t.id, after(s))!.needsReply).toBe(false)
      expect(pendingHumanAlerts(t.db, undefined, after(s))).toEqual([])
    }
    expect(watchHandedChats(t.db, after(300))).toBe(1)
    expect(t.listed(after(300)).needsReply).toBe(true)
    expect(getConversationDetail(t.db, t.id, after(300))!.needsReply).toBe(true)
    expect(pendingHumanAlerts(t.db, undefined, after(300))).toMatchObject([{ question: 'boleh', reason: expect.stringContaining('ChatGercep belum menjawab') }])
    expect(t.pending()).toEqual([])
  })

  it('is noticed too when only the first of several messages waited long enough', async () => {
    const t = await handed()
    await t.says('boleh', after(0))
    await t.says('kak?', after(240))
    expect(watchHandedChats(t.db, after(300))).toBe(1)
  })

  it('alerts once, not again for a newer message ChatGercep may still answer', async () => {
    const t = await handed()
    updateSettings(t.db, { telegramChatId: 222, ownerAlertPhone: '+6285710303705' })
    const tg = fakeTelegram()
    const alerts = (s: number) => processHumanAlerts(t.db, { wa: t.wa.client, telegram: tg.client }, after(s))
    await t.says('boleh', after(0))
    watchHandedChats(t.db, after(300))
    expect(await alerts(301)).toBe(1)
    expect(await alerts(320)).toBe(0)
    await t.says('halo?', after(330))
    watchHandedChats(t.db, after(340))
    expect(await alerts(341)).toBe(0)
    expect(tg.sent).toHaveLength(1)
    expect(t.wa.calls.map((c) => c.to)).toEqual(['+6285710303705'])
    // Left waiting as well: a new alert, about that message.
    watchHandedChats(t.db, after(630))
    expect(await alerts(631)).toBe(1)
    expect(tg.sent[1]).toContain('halo?')
  })

  it('is settled by the answer, but not by one written before the newest question', async () => {
    const t = await handed()
    await t.says('boleh', after(0))
    await t.says('harganya?', after(20))
    watchHandedChats(t.db, after(320))
    await t.answers('Robotnya begini Kak', after(10), after(330)) // reported late
    expect(t.chat().needsHuman).toBe(true)
    await t.answers('99 ribu Kak', after(340))
    expect(t.chat().needsHuman).toBe(false)
  })

  it('is not suspected when the answer was reported before the question', async () => {
    const t = await handed()
    // One round of polling: replies sent elsewhere are read first, the leads' messages after them.
    await t.answers('Robotnya begini Kak', after(18), after(24))
    await t.says('boleh', after(10), after(24))
    expect(getConversationDetail(t.db, t.id, after(25))!.messages.map((m) => m.author)).toEqual(['template', 'lead', 'chatgercep'])
    expect(t.listed(after(25))).toMatchObject({ lastMessage: 'Robotnya begini Kak', needsReply: false })
    expect(watchHandedChats(t.db, after(3600))).toBe(0)
    expect(t.pending()).toEqual([])
    expect(t.listed(after(3600)).needsReply).toBe(false)
    expect(getConversationDetail(t.db, t.id, after(3600))!.needsReply).toBe(false)
  })

  it('gets the five minutes after an outage of this app too, as the answer is read later', async () => {
    const t = await handed()
    await t.says('boleh', after(0), after(7200))
    expect(watchHandedChats(t.db, after(7201))).toBe(0)
    await t.answers('Robotnya begini Kak', after(12), after(7220))
    expect(watchHandedChats(t.db, after(9000))).toBe(0)
    expect(t.chat().needsHuman).toBe(false)
  })

  it('is never taken for answered by the opener, also when this computer runs ahead', async () => {
    const t = await handed()
    await t.says('boleh', after(-60), after(10)) // SendWia's clock is behind ours
    expect(watchHandedChats(t.db, after(310))).toBe(1)
  })
})

describe('the owner in a chat ChatGercep answers', () => {
  it('needs a person at once after "Ambil Alih"', async () => {
    const t = await handed()
    setConversationMode(t.db, t.id, 'human', after(5))
    await t.says('halo', after(10))
    expect(watchHandedChats(t.db, after(11))).toBe(1)
    expect(pendingHumanAlerts(t.db, undefined, after(11))).toMatchObject([{ reason: 'Kamu sedang Ambil Alih chat ini.' }])
  })

  it('gives ChatGercep a new five minutes after "Serahkan ke AI", without a message from here', async () => {
    const t = await handed()
    await t.says('boleh', after(0))
    watchHandedChats(t.db, after(300))
    setConversationMode(t.db, t.id, 'ai', after(400))
    await work(t.db, t.wa, after(500))
    expect(t.chat().needsHuman).toBe(false)
    await work(t.db, t.wa, after(700))
    expect(t.chat().needsHuman).toBe(true)
    expect(t.wa.calls).toEqual([])
  })

  it('pauses ChatGercep for an hour before a manual reply', async () => {
    const t = await handed({ jeda: () => (expect(t.wa.calls).toEqual([]), { ok: true }) })
    await t.says('boleh', after(0))
    watchHandedChats(t.db, after(300))
    expect(await sendManualReply(t.db, t.wa.client, t.id, 'Saya bantu ya Kak', after(310))).toEqual({ ok: true })
    expect(t.chatgercep.requests.map((r) => r.body)).toEqual([{ aksi: 'jeda', telepon: PHONE, menit: 60 }])
    expect(t.wa.calls).toMatchObject([{ kind: 'text', body: 'Saya bantu ya Kak', from: t.account.id }])
    expect(getConversationDetail(t.db, t.id, after(311))!.messages.at(-1)).toMatchObject({ author: 'human' })
    expect(t.chat().needsHuman).toBe(false)
  })

  it('does not shorten the pause of a chat that was taken over', async () => {
    const t = await handed()
    await t.says('boleh', after(0))
    setConversationMode(t.db, t.id, 'human', after(5))
    await sendManualReply(t.db, t.wa.client, t.id, 'Halo Kak', after(10))
    expect(t.chatgercep.sent('jeda')).toMatchObject([{ menit: 1440 }])
  })

  it.each([
    ['cannot be reached', (_db: Db) => {}, 'tidak bisa dihubungi'],
    ['is disconnected', (db: Db) => updateSettings(db, { chatgercep: null }), 'tidak terhubung'],
    ['now belongs to another number', (db: Db) => linkChatgercep(db, '628999'), 'nomor lain'],
  ])('sends the reply anyway, with a warning, when ChatGercep %s', async (_name, change, reason) => {
    const t = await handed({ jeda: noAnswer })
    await t.says('boleh', after(0))
    change(t.db)
    expect(await sendManualReply(t.db, t.wa.client, t.id, 'Halo Kak', after(10))).toEqual({ ok: true, warning: expect.stringContaining(reason) })
    expect(t.wa.calls).toHaveLength(1)
  })

  it('says nothing to ChatGercep when the reply cannot be sent at all', async () => {
    const t = await handed({ jeda: refusal(500, 'galat_server') })
    expect(await sendManualReply(t.db, t.wa.client, t.id, 'Halo', after(10))).toMatchObject({ ok: false }) // the lead never wrote
    expect(await sendManualReply(t.db, null, t.id, 'Halo', after(10))).toMatchObject({ ok: false })
    expect(t.chatgercep.requests).toEqual([])
  })

  it('leaves chats handed over before a disconnect with ChatGercep', async () => {
    const t = await handed()
    updateSettings(t.db, { chatgercep: null })
    await t.says('boleh', after(10))
    await work(t.db, t.wa, after(60))
    expect(t.wa.calls).toEqual([])
    expect(t.chat().handledBy).toBe('chatgercep')
  })
})
