import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { addMessage, getOrCreateConversation } from '@/lib/conversations/repo'
import { conversations, jobs, leads, messages, optOuts } from '@/lib/db/schema'
import { pendingHumanAlerts } from '@/lib/alerts/human'
import { processAiJobs } from '@/lib/inbound/ai-jobs'
import { SendwiaError } from '@/lib/sendwia/api'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { testDb } from '../helpers/db'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'
import { startBatch } from '../helpers/outreach'

const NOW = new Date('2026-10-19T10:00:00Z')
const LATER = new Date(NOW.getTime() + 30_000)
const noSleep = { sleep: async () => {} }

/** A lead that just wrote `body`, with the AI's job for it. */
function openedChat(body = 'harganya berapa kak?') {
  const db = testDb()
  const lead = insertLead(db, { phoneE164: '+6281234567890' })
  const conv = getOrCreateConversation(db, lead.id, NOW)
  db.update(conversations).set({ lastInboundAt: NOW }).where(eq(conversations.id, conv.id)).run()
  const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body }, NOW)
  db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id }, status: 'pending' }).run()
  return { db, lead, conv, msg }
}

describe('processAiJobs', () => {
  it('handles keyword opt-out without calling AI', async () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+971501234567' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    const msg = addMessage(db, {
      conversationId: conv.id,
      direction: 'in',
      author: 'lead',
      body: 'STOP messaging me please',
    }, NOW)

    db.insert(jobs).values({
      type: 'ai_reply',
      payload: { conversationId: conv.id, messageId: msg.id },
      status: 'pending',
    }).run()

    const wa = fakeWa()
    const fakeAi = {
      async respond() {
        throw new Error('should not be called')
      },
    }

    const res = await processAiJobs(db, wa.client, fakeAi, LATER)
    expect(res.processed).toBe(1)
    expect(wa.calls).toHaveLength(1)
    expect(wa.calls[0].to).toBe('+971501234567')

    expect(db.select().from(optOuts).where(eq(optOuts.phoneE164, '+971501234567')).all()).toHaveLength(1)
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.status).toBe('opted_out')
  })

  it('replies with AI decision and updates lead intent', async () => {
    const db = testDb()
    const lead = insertLead(db, { name: 'Acme', phoneE164: '+971501234567' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    db.update(conversations).set({ lastInboundAt: NOW }).where(eq(conversations.id, conv.id)).run()
    const msg = addMessage(db, {
      conversationId: conv.id,
      direction: 'in',
      author: 'lead',
      body: 'What is your MOQ?',
    }, NOW)

    db.insert(jobs).values({
      type: 'ai_reply',
      payload: { conversationId: conv.id, messageId: msg.id },
      status: 'pending',
    }).run()

    const wa = fakeWa()
    const fakeAi = {
      async respond() {
        return { reply: 'Our MOQ is 1 container (18 MT).', intent: 'question' as const }
      },
    }

    const res = await processAiJobs(db, wa.client, fakeAi, LATER)
    expect(res.processed).toBe(1)
    expect(wa.calls).toHaveLength(1)
    expect(wa.calls[0].body).toBe('Our MOQ is 1 container (18 MT).')

    const updatedConv = db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!
    expect(updatedConv.aiReplyCount).toBe(1)
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.intent).toBe('question')
  })

  it('flags needsHuman and sends nothing if AI fails', async () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+971501234567' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    db.update(conversations).set({ lastInboundAt: NOW }).where(eq(conversations.id, conv.id)).run()
    const msg = addMessage(db, {
      conversationId: conv.id,
      direction: 'in',
      author: 'lead',
      body: 'Hello',
    }, NOW)

    db.insert(jobs).values({
      type: 'ai_reply',
      payload: { conversationId: conv.id, messageId: msg.id },
      status: 'pending',
    }).run()

    const wa = fakeWa()
    const failingAi = {
      async respond() {
        throw new Error('AI network timeout')
      },
    }

    await processAiJobs(db, wa.client, failingAi, LATER)
    expect(wa.calls).toHaveLength(0)
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!.needsHuman).toBe(true)
  })
})
describe('processAiJobs one reply per chat', () => {
  function setup() {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+971501234567' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    db.update(conversations).set({ lastInboundAt: NOW }).where(eq(conversations.id, conv.id)).run()
    const say = (body: string, at: Date, direction: 'in' | 'out' = 'in') => {
      const msg = addMessage(db, { conversationId: conv.id, direction, author: direction === 'in' ? 'lead' : 'ai', body }, at)
      if (direction === 'in') {
        db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id }, status: 'pending' }).run()
      }
      return msg
    }
    const asked: number[] = []
    const ai = (reply = 'Baik, kami bantu.') => ({
      async respond({ messages: history }: { messages: unknown[] }) {
        asked.push(history.length)
        return { reply, intent: 'question' as const }
      },
    })
    const pendingJobs = () => db.select().from(jobs).where(eq(jobs.status, 'pending')).all().length
    return { db, conv, say, ai, asked, pendingJobs }
  }

  it('answers a burst of messages once, after the lead goes quiet', async () => {
    const { db, say, ai, asked, pendingJobs } = setup()
    say('Halo', NOW)
    say('Ini apa ya?', new Date(NOW.getTime() + 5_000))
    const wa = fakeWa()

    await processAiJobs(db, wa.client, ai(), new Date(NOW.getTime() + 7_000))
    expect(wa.calls).toHaveLength(0)
    expect(pendingJobs()).toBe(1)

    await processAiJobs(db, wa.client, ai(), new Date(NOW.getTime() + 40_000))
    expect(wa.calls).toHaveLength(1)
    expect(asked).toEqual([2])
    expect(pendingJobs()).toBe(0)
  })

  it('does not answer a message that was already answered', async () => {
    const { db, say, ai } = setup()
    say('Halo', NOW)
    say('Halo juga, ada yang bisa dibantu?', new Date(NOW.getTime() + 1_000), 'out')
    const wa = fakeWa()
    await processAiJobs(db, wa.client, ai(), LATER)
    expect(wa.calls).toHaveLength(0)
  })

  it('does not loop on a repeated auto-reply', async () => {
    const { db, say, ai } = setup()
    say('Terima kasih telah menghubungi kami.', NOW)
    const wa = fakeWa()
    await processAiJobs(db, wa.client, ai(), LATER)
    expect(wa.calls).toHaveLength(1)

    const again = new Date(LATER.getTime() + 60_000)
    say('  terima kasih telah menghubungi kami. ', again)
    await processAiJobs(db, wa.client, ai(), new Date(again.getTime() + 30_000))
    expect(wa.calls).toHaveLength(1)
  })

  it('sends nothing when the AI recognises an automated message', async () => {
    const { db, conv, say, ai } = setup()
    say('Pesan otomatis: kami akan segera membalas.', NOW)
    const wa = fakeWa()
    await processAiJobs(db, wa.client, ai(''), LATER)
    expect(wa.calls).toHaveLength(0)
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!.aiReplyCount).toBe(0)
  })
})

describe('processAiJobs automated messages', () => {
  it('stays quiet on an auto_reply without asking for a human', async () => {
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+6285711302184' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    db.update(conversations).set({ lastInboundAt: NOW }).where(eq(conversations.id, conv.id)).run()
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Terima kasih telah menghubungi rumah kita. Untuk stok dan harga saat ini: ...' }, NOW)
    db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id }, status: 'pending' }).run()
    const wa = fakeWa()
    await processAiJobs(db, wa.client, { respond: async () => ({ reply: '', intent: 'auto_reply' as const }) }, LATER)
    expect(wa.calls).toHaveLength(0)
    const after = db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!
    expect(after).toMatchObject({ needsHuman: false, mode: 'ai' })
  })
})

describe('processAiJobs settings', () => {
  function chatWith(db: ReturnType<typeof testDb>, replies = 0) {
    const lead = insertLead(db, { phoneE164: '+6281234567890' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    db.update(conversations).set({ lastInboundAt: NOW, aiReplyCount: replies }).where(eq(conversations.id, conv.id)).run()
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Berapa harganya?' }, NOW)
    db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id }, status: 'pending' }).run()
    return conv
  }
  const ai = { respond: async () => ({ reply: 'Rp119.000/bulan', intent: 'question' as const }) }

  it('leaves replies to a person when AI auto-reply is off', async () => {
    const db = testDb()
    updateSettings(db, { aiAutoReply: false })
    chatWith(db)
    const wa = fakeWa()
    await processAiJobs(db, wa.client, ai, LATER)
    expect(wa.calls).toHaveLength(0)
    expect(db.select().from(jobs).where(eq(jobs.status, 'pending')).all()).toHaveLength(0)
  })

  it('uses the configured reply limit and wait', async () => {
    const db = testDb()
    updateSettings(db, { maxAiReplies: 2, replyDelaySec: 60 })
    const conv = chatWith(db, 2)
    const wa = fakeWa()
    await processAiJobs(db, wa.client, ai, LATER)
    expect(db.select().from(jobs).where(eq(jobs.status, 'pending')).all()).toHaveLength(1)

    await processAiJobs(db, wa.client, ai, new Date(NOW.getTime() + 61_000))
    expect(wa.calls).toHaveLength(0)
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!.needsHuman).toBe(true)
  })
})

describe('processAiJobs handoff and prospect profile', () => {
  it('sends the holding reply, flags the chat and passes the lead profile to the AI', async () => {
    const db = testDb()
    const lead = insertLead(db, { name: 'Kumo Shabu', category: 'Restoran Jepang', city: 'Jakarta', rating: 4.6, ratingCount: 330, about: 'Restoran shabu-shabu.', phoneE164: '+6281111111111' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    db.update(conversations).set({ lastInboundAt: NOW }).where(eq(conversations.id, conv.id)).run()
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Bisa diskon untuk 12 cabang?' }, NOW)
    db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id }, status: 'pending' }).run()
    let seen: unknown
    const ai = {
      async respond(ctx: { lead?: unknown }) {
        seen = ctx.lead
        return { reply: 'Untuk 12 cabang saya cek dulu ke tim ya Kak.', intent: 'needs_human' as const }
      },
    }
    const wa = fakeWa()
    await processAiJobs(db, wa.client, ai, LATER)
    expect(seen).toEqual({ kind: 'business', category: 'Restoran Jepang', city: 'Jakarta', rating: 4.6, ratingCount: 330, about: 'Restoran shabu-shabu.' })
    expect(wa.calls).toEqual([{ kind: 'text', to: '+6281111111111', body: 'Untuk 12 cabang saya cek dulu ke tim ya Kak.', idempotencyKey: expect.stringMatching(/^reply-/) }])
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!.needsHuman).toBe(true)
  })
})

describe('hand-over when the lead is interested', () => {
  function interestedChat() {
    const db = testDb()
    const lead = insertLead(db, { name: 'Salon Cantika', phoneE164: '+6281234500000' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    db.update(conversations).set({ lastInboundAt: NOW }).where(eq(conversations.id, conv.id)).run()
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Boleh lihat foto modelnya?' }, NOW)
    db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id }, status: 'pending' }).run()
    return { db, lead, conv }
  }
  const interestedAi = (seen: unknown[] = []) => ({
    respond: async (ctx: unknown) => (seen.push(ctx), { reply: 'Siap, Kak, sebentar ya aku siapin fotonya.', intent: 'interested' as const }),
  })

  it('sends a short bridge line, then gives the chat to the owner and stays out of it', async () => {
    const { db, lead, conv } = interestedChat()
    updateSettings(db, { aiHandoffOnInterest: true })
    const wa = fakeWa()
    const seen: { handoffOnInterest?: boolean }[] = []
    await processAiJobs(db, wa.client, interestedAi(seen) as never, LATER)

    expect(seen[0].handoffOnInterest).toBe(true)
    expect(wa.calls).toEqual([{ kind: 'text', to: '+6281234500000', body: 'Siap, Kak, sebentar ya aku siapin fotonya.', idempotencyKey: expect.stringMatching(/^reply-/) }])
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()).toMatchObject({ mode: 'human', needsHuman: true })
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.intent).toBe('interested')
    const [alert] = pendingHumanAlerts(db, undefined, LATER)
    expect(alert.reason).toContain('Calon pembeli tertarik')

    // The next lead message waits for the owner.
    const next = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Ditunggu ya' }, LATER)
    db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: next.id }, status: 'pending' }).run()
    await processAiJobs(db, wa.client, interestedAi() as never, new Date(LATER.getTime() + 30_000))
    expect(wa.calls).toHaveLength(1)
  })

  it('keeps selling to the close when the hand-over is switched off', async () => {
    const { db, conv } = interestedChat()
    updateSettings(db, { aiHandoffOnInterest: false })
    const wa = fakeWa()
    await processAiJobs(db, wa.client, interestedAi() as never, LATER)
    expect(wa.calls).toHaveLength(1)
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()).toMatchObject({ mode: 'ai', needsHuman: false })
  })

  it('sends attached campaign promo photos when lead asks or AI sets sendPhotos', async () => {
    const db = testDb()
    const lead = insertLead(db, { name: 'SMA Bhakti', phoneE164: '+6285695760000' })
    startBatch(db, [lead.id], NOW, {
      instructions: 'Promo shawarma',
      images: ['/api/media/uploads/shawarma1.jpg', '/api/media/uploads/shawarma2.jpg'],
    })

    const conv = getOrCreateConversation(db, lead.id, NOW)
    db.update(conversations).set({ lastInboundAt: NOW }).where(eq(conversations.id, conv.id)).run()
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Waalaikumsalam boleh pak, kirim fotonya' }, NOW)
    db.insert(jobs).values({ type: 'ai_reply', payload: { conversationId: conv.id, messageId: msg.id }, status: 'pending' }).run()

    updateSettings(db, { aiHandoffOnInterest: false })
    const wa = fakeWa()
    const fakeAi = {
      respond: async () => ({
        reply: 'Berikut info promo dan fotonya ya Pak:',
        intent: 'question' as const,
        sendPhotos: true,
      }),
    }

    const res = await processAiJobs(db, wa.client, fakeAi, LATER, noSleep)
    expect(res.processed).toBe(1)
    expect(wa.calls).toHaveLength(3) // 1 text + 2 images
    expect(wa.calls[0]).toMatchObject({ kind: 'text', to: '+6285695760000', body: 'Berikut info promo dan fotonya ya Pak:' })
    expect(wa.calls[1]).toMatchObject({ kind: 'image', to: '+6285695760000', image: '/api/media/uploads/shawarma1.jpg' })
    expect(wa.calls[2]).toMatchObject({ kind: 'image', to: '+6285695760000', image: '/api/media/uploads/shawarma2.jpg' })

    const photosInDb = db.select().from(messages).where(eq(messages.mediaUrl, '/api/media/uploads/shawarma1.jpg')).all()
    expect(photosInDb).toHaveLength(1)
  })

  it('automatically recovers unanswered chats without requiring manual buttons', async () => {
    const { recoverUnansweredChats } = await import('@/lib/inbound/ai-jobs')
    const db = testDb()
    const lead = insertLead(db, { name: 'Captain Barbershop', phoneE164: '+6281217270000' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'template', body: 'Halo Kak' }, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Terima kasih, ada yang bisa dibantu?' }, NOW)

    // Simulate chat that was flagged needsHuman and has no pending job
    db.update(conversations).set({ needsHuman: true, mode: 'ai' }).where(eq(conversations.id, conv.id)).run()

    const count = recoverUnansweredChats(db, LATER)
    expect(count).toBe(1)

    // Verify conversation was reset to AI and queued
    const updatedConv = db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!
    expect(updatedConv.needsHuman).toBe(false)
    expect(updatedConv.mode).toBe('ai')

    const pendingJobs = db.select().from(jobs).where(eq(jobs.status, 'pending')).all()
    expect(pendingJobs).toHaveLength(1)
    expect(pendingJobs[0].payload).toMatchObject({ conversationId: conv.id, forceReply: true })
  })

  it('retries a lead message only once when the AI still stays quiet', async () => {
    const { recoverUnansweredChats } = await import('@/lib/inbound/ai-jobs')
    const db = testDb()
    const lead = insertLead(db, { phoneE164: '+6281217270001' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'template', body: 'Halo Kak' }, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Terima kasih telah menghubungi kami' }, NOW)

    expect(recoverUnansweredChats(db, LATER)).toBe(1)
    // The AI reads it as an away notice and sends nothing.
    const wa = fakeWa()
    await processAiJobs(db, wa.client, { respond: async () => ({ reply: '', intent: 'auto_reply' as const }) }, LATER)
    expect(wa.calls).toHaveLength(0)

    expect(recoverUnansweredChats(db, new Date(LATER.getTime() + 600_000))).toBe(0)

    // A new message from the lead can be retried again.
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Mau tanya harga' }, LATER)
    db.update(jobs).set({ status: 'done' }).run()
    expect(recoverUnansweredChats(db, new Date(LATER.getTime() + 900_000))).toBe(1)
  })

  it('leaves chats the owner took over and old chats alone', async () => {
    const { recoverUnansweredChats } = await import('@/lib/inbound/ai-jobs')
    const db = testDb()
    const human = getOrCreateConversation(db, insertLead(db, { phoneE164: '+6281217270002' }).id, NOW)
    addMessage(db, { conversationId: human.id, direction: 'in', author: 'lead', body: 'Halo' }, NOW)
    db.update(conversations).set({ mode: 'human' }).where(eq(conversations.id, human.id)).run()

    const old = getOrCreateConversation(db, insertLead(db, { phoneE164: '+6281217270003' }).id, NOW)
    addMessage(db, { conversationId: old.id, direction: 'in', author: 'lead', body: 'Halo' }, NOW)

    expect(recoverUnansweredChats(db, new Date(NOW.getTime() + 3 * 24 * 3600_000))).toBe(0)
    expect(db.select().from(jobs).all()).toHaveLength(0)
  })

  it('prunes finished jobs older than three days', async () => {
    const { pruneDoneJobs } = await import('@/lib/inbound/ai-jobs')
    const db = testDb()
    const old = new Date(NOW.getTime() - 4 * 24 * 3600_000)
    db.insert(jobs).values([
      { type: 'ai_reply', payload: { conversationId: 1, messageId: 1 }, status: 'done', createdAt: old },
      { type: 'ai_reply', payload: { conversationId: 1, messageId: 2 }, status: 'pending', createdAt: old },
      { type: 'ai_reply', payload: { conversationId: 1, messageId: 3 }, status: 'done', createdAt: NOW },
    ]).run()

    expect(pruneDoneJobs(db, NOW)).toBe(1)
    expect(db.select().from(jobs).all().map((j) => j.payload.messageId)).toEqual([2, 3])
  })
})

describe('processAiJobs bubbles', () => {
  const twoParts = { respond: async () => ({ reply: 'Mulai Rp85.000/kg, Kak.\n\nOngkir gratis buat Bandung.', intent: 'question' as const }) }

  it('sends a reply as one message, because Meta charges each one', async () => {
    const { db, conv } = openedChat()
    const wa = fakeWa()
    const pauses: number[] = []
    await processAiJobs(db, wa.client, twoParts, LATER, { sleep: async (ms) => void pauses.push(ms) })
    expect(wa.calls.map((c) => c.body)).toEqual(['Mulai Rp85.000/kg, Kak.\n\nOngkir gratis buat Bandung.'])
    expect(pauses).toEqual([])
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!.aiReplyCount).toBe(1)
  })

  it('sends several short messages with a typing pause between them when that is switched on', async () => {
    const { db, conv } = openedChat()
    updateSettings(db, { splitReplies: true })
    const wa = fakeWa()
    const pauses: number[] = []
    await processAiJobs(db, wa.client, twoParts, LATER, { sleep: async (ms) => void pauses.push(ms) })

    expect(wa.calls.map((c) => c.body)).toEqual(['Mulai Rp85.000/kg, Kak.', 'Ongkir gratis buat Bandung.'])
    expect(pauses).toHaveLength(1)
    const out = db.select().from(messages).where(eq(messages.direction, 'out')).all()
    expect(out.map((m) => m.body)).toEqual(['Mulai Rp85.000/kg, Kak.', 'Ongkir gratis buat Bandung.'])
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!.aiReplyCount).toBe(1)
  })
})

describe("processAiJobs and Meta's rules", () => {
  const ai = { respond: async () => ({ reply: 'Siap Kak', intent: 'question' as const }) }
  const chatOf = (db: ReturnType<typeof testDb>) => db.select().from(conversations).get()!

  it('hands the chat to a person once the 24 hours are over, without asking the AI', async () => {
    const { db } = openedChat()
    const wa = fakeWa()
    const silent = { respond: async () => Promise.reject(new Error('should not be called')) }
    await processAiJobs(db, wa.client, silent, new Date(NOW.getTime() + 24 * 3600_000 + 1000))
    expect(wa.calls).toHaveLength(0)
    expect(chatOf(db).needsHuman).toBe(true)
    expect(db.select().from(jobs).get()!.status).toBe('done')
  })

  it('still answers just before the 24 hours are over', async () => {
    const { db } = openedChat()
    const wa = fakeWa()
    await processAiJobs(db, wa.client, ai, new Date(NOW.getTime() + 24 * 3600_000 - 1000))
    expect(wa.calls).toHaveLength(1)
  })

  it('pauses sending and tells the owner why when the balance is empty', async () => {
    const { db } = openedChat()
    const wa = fakeWa(() => new SendwiaError(422, 'insufficient_balance', 'Saldo tidak cukup'))
    await processAiJobs(db, wa.client, ai, LATER)
    expect(getSettings(db)).toMatchObject({ globalPause: true, pauseReason: 'Saldo tidak cukup' })
    expect(chatOf(db)).toMatchObject({ needsHuman: true, aiReplyCount: 0 })
    expect(db.select().from(messages).where(eq(messages.direction, 'out')).all()).toEqual([])
  })

  it('leaves one chat to a person, without pausing, when only that send fails', async () => {
    const { db } = openedChat()
    const wa = fakeWa(() => new Error('Nomor WhatsApp CS 1 sedang tidak terhubung'))
    await processAiJobs(db, wa.client, ai, LATER)
    expect(getSettings(db).globalPause).toBe(false)
    expect(chatOf(db).needsHuman).toBe(true)
  })

  it('counts an opt-out even when SendWia refuses the goodbye', async () => {
    const { db, lead } = openedChat('STOP')
    const wa = fakeWa(() => new SendwiaError(422, 'recipient_unsubscribed', 'Sudah STOP'))
    await processAiJobs(db, wa.client, ai, LATER)
    expect(wa.calls).toHaveLength(1)
    expect(db.select().from(leads).where(eq(leads.id, lead.id)).get()!.status).toBe('opted_out')
    expect(db.select().from(messages).where(eq(messages.direction, 'out')).all()).toEqual([])
    expect(db.select().from(jobs).get()!.status).toBe('done')
  })
})
