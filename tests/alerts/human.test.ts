import { describe, expect, it } from 'vitest'
import { processHumanAlerts } from '@/lib/alerts/human'
import { addMessage, flagNeedsHuman, getOrCreateConversation, sendManualReply } from '@/lib/conversations/repo'
import { conversations } from '@/lib/db/schema'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import type { TelegramClient } from '@/lib/telegram/client'
import { testDb } from '../helpers/db'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'

function fakeTelegram() {
  const sent: { chatId: number; html: string }[] = []
  const client: TelegramClient = {
    getMe: async () => ({ username: 'bot' }),
    getUpdates: async () => [],
    sendMessage: async (chatId, html) => void sent.push({ chatId, html }),
  }
  return { client, sent }
}

function waitingChat(db: ReturnType<typeof testDb>, phone = '+6281111111111') {
  const lead = insertLead(db, { name: 'Salon Cantika', phoneE164: phone })
  const conv = getOrCreateConversation(db, lead.id)
  addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'Halo Kak' })
  const question = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Dipaketin pake JNE?' })
  addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'Aku cek dulu ya Kak' })
  db.update(conversations).set({ lastInboundAt: new Date() }).run()
  flagNeedsHuman(db, conv.id)
  return { lead, conv, question }
}

describe('processHumanAlerts', () => {
  it('alerts Telegram and the owner WhatsApp once per lead message, with the question and a link', async () => {
    const db = testDb()
    updateSettings(db, { telegramChatId: 222, ownerAlertPhone: '+6285710303705' })
    const { conv } = waitingChat(db)
    const tg = fakeTelegram()
    const wa = fakeWa()

    expect(await processHumanAlerts(db, { telegram: tg.client, wa: wa.client, appUrl: 'https://app.example' })).toBe(1)
    expect(tg.sent[0].html).toContain('Perlu dibalas manusia')
    expect(tg.sent[0].html).toContain('Dipaketin pake JNE?')
    expect(tg.sent[0].html).toContain('https://app.example/inbox')
    expect(wa.calls).toEqual([{ kind: 'text', to: '+6285710303705', body: expect.stringContaining('Salon Cantika (+6281111111111)') }])

    expect(await processHumanAlerts(db, { telegram: tg.client, wa: wa.client })).toBe(0) // not again

    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Halo?' })
    expect(await processHumanAlerts(db, { telegram: tg.client, wa: wa.client })).toBe(1) // a new question
  })

  it('forgets a chat once it is answered, and needs a channel to do anything', async () => {
    const db = testDb()
    const { conv } = waitingChat(db)
    expect(await processHumanAlerts(db, { telegram: fakeTelegram().client })).toBe(0) // no paired chat
    expect(getSettings(db).humanAlerts).toEqual({})

    updateSettings(db, { telegramChatId: 222 })
    const tg = fakeTelegram()
    await processHumanAlerts(db, { telegram: tg.client })
    expect(Object.keys(getSettings(db).humanAlerts)).toEqual([`wa:${conv.id}`])

    // Answered by hand: the handoff ends and the alert record is dropped.
    db.update(conversations).set({ lastInboundAt: new Date() }).run()
    expect(await sendManualReply(db, fakeWa().client, conv.id, 'JNE bisa Kak')).toEqual({ ok: true })
    await processHumanAlerts(db, { telegram: tg.client })
    expect(getSettings(db).humanAlerts).toEqual({})
  })

  it('does not WhatsApp the owner about a chat with the owner own number', async () => {
    const db = testDb()
    updateSettings(db, { telegramChatId: 222, ownerAlertPhone: '+6285710303705' })
    waitingChat(db, '+6285710303705')
    const tg = fakeTelegram()
    const wa = fakeWa()
    expect(await processHumanAlerts(db, { telegram: tg.client, wa: wa.client })).toBe(1)
    expect(tg.sent).toHaveLength(1)
    expect(wa.calls).toHaveLength(0)
  })
})
