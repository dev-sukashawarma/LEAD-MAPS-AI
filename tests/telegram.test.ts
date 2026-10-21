import { describe, expect, it } from 'vitest'
import { addMessage, flagNeedsHuman, getOrCreateConversation } from '@/lib/conversations/repo'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import type { TelegramClient, TelegramUpdate } from '@/lib/telegram/client'
import { escapeHtml, forwardEmailsToTelegram, forwardToTelegram, processTelegramUpdates } from '@/lib/telegram/monitor'
import { addTelegramRecipient, listTelegramRecipients, setTelegramScope } from '@/lib/telegram/recipients'
import { emailThreads } from '@/lib/db/schema'
import { addEmailMessage } from '@/lib/email/repo'
import { testDb } from './helpers/db'
import { insertLead } from './helpers/leads'

function fakeTelegram(updates: TelegramUpdate[] = []) {
  const sent: { chatId: number; html: string }[] = []
  const offsets: number[] = []
  const client: TelegramClient = {
    getMe: async () => ({ username: 'lead_maps_ai_bot' }),
    getUpdates: async (offset) => {
      offsets.push(offset)
      return updates.filter((u) => u.update_id >= offset)
    },
    sendMessage: async (chatId, html) => {
      sent.push({ chatId, html })
    },
  }
  return { client, sent, offsets }
}

const msg = (update_id: number, chatId: number, text: string): TelegramUpdate => ({
  update_id,
  message: { chat: { id: chatId, first_name: 'Maulana' }, text },
})

describe('Telegram pairing', () => {
  it('adds each chat that sends an invite code as a recipient, and turns others away', async () => {
    const db = testDb()
    updateSettings(db, { telegramLinkCode: '482913' })
    const tg = fakeTelegram([msg(10, 111, '/start 999999'), msg(11, 222, '/start 482913')])
    await processTelegramUpdates(db, tg.client)

    expect(getSettings(db)).toMatchObject({ telegramLinkCode: null, telegramUpdateOffset: 12, telegramBotUsername: 'lead_maps_ai_bot' })
    expect(listTelegramRecipients(db)).toMatchObject([{ chatId: 222, name: 'Maulana', scope: 'all' }])
    expect(tg.sent.find((m) => m.chatId === 111)?.html).toContain('privat')
    expect(tg.sent.find((m) => m.chatId === 111)?.html).toContain('Tambah penerima')
    expect(tg.sent.find((m) => m.chatId === 222)?.html).toContain('Terhubung')

    // A team group joins with a second invite, sent as /start@bot in the group.
    updateSettings(db, { telegramLinkCode: '111222' })
    const group: TelegramUpdate = { update_id: 12, message: { chat: { id: -500, title: 'Tim Sales' }, text: '/start@lead_maps_ai_bot 111222' } }
    await processTelegramUpdates(db, fakeTelegram([group]).client)
    expect(listTelegramRecipients(db).map((r) => [r.chatId, r.name])).toEqual([
      [222, 'Maulana'],
      [-500, 'Tim Sales'],
    ])
  })

  it('removes only the chat that sends /stop', async () => {
    const db = testDb()
    updateSettings(db, { telegramBotUsername: 'b' })
    addTelegramRecipient(db, 222, 'Maulana')
    addTelegramRecipient(db, 333, 'Akbar')
    await processTelegramUpdates(db, fakeTelegram([msg(5, 222, '/stop')]).client)
    expect(listTelegramRecipients(db).map((r) => r.chatId)).toEqual([333])
  })

  it('carries over the chat paired before several recipients existed', () => {
    const db = testDb()
    updateSettings(db, { telegramChatId: 222, telegramChatName: 'Maulana' })
    expect(listTelegramRecipients(db)).toMatchObject([{ chatId: 222, name: 'Maulana' }])
    expect(getSettings(db).telegramChatId).toBeNull()
  })
})

describe('forwardToTelegram', () => {
  it('starts after existing history, then forwards new chat messages with a handoff alert', async () => {
    const db = testDb()
    const lead = insertLead(db, { name: 'Kumo <Shabu>', phoneE164: '+6281111111111' })
    const conv = getOrCreateConversation(db, lead.id)
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'old' })
    updateSettings(db, { telegramChatId: 222 })
    const tg = fakeTelegram()

    expect(await forwardToTelegram(db, tg.client)).toBe(0)
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Berapa harganya?' })
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'ai', body: 'Rp49.000/bulan & gratis 7 hari' })
    flagNeedsHuman(db, conv.id)

    expect(await forwardToTelegram(db, tg.client, 'https://app.example')).toBe(2)
    expect(tg.sent.map((m) => m.chatId)).toEqual([222, 222])
    expect(tg.sent[0].html).toContain('💬 <b>Kumo &lt;Shabu&gt;</b> · +6281111111111\nBerapa harganya?')
    expect(tg.sent[1].html).toContain('🤖 <b>AI → Kumo &lt;Shabu&gt;</b>\nRp49.000/bulan &amp; gratis 7 hari')
    expect(tg.sent[1].html).toContain('<a href="https://app.example/inbox">Buka WhatsApp AI</a>')
    expect(await forwardToTelegram(db, tg.client)).toBe(0)
  })

  it('sends every message to each "all" recipient and none to alerts-only ones', async () => {
    const db = testDb()
    const lead = insertLead(db)
    const conv = getOrCreateConversation(db, lead.id)
    addTelegramRecipient(db, 222, 'Maulana')
    const cs = addTelegramRecipient(db, 333, 'CS')
    addTelegramRecipient(db, 444, 'Akbar')
    setTelegramScope(db, cs.id, 'alerts')
    const tg = fakeTelegram()
    await forwardToTelegram(db, tg.client)
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Halo' })
    expect(await forwardToTelegram(db, tg.client)).toBe(1)
    expect(tg.sent.map((m) => m.chatId)).toEqual([222, 444])
  })

  it('does nothing until a chat is paired', async () => {
    expect(await forwardToTelegram(testDb(), fakeTelegram().client)).toBe(0)
    expect(escapeHtml('a<b>&')).toBe('a&lt;b&gt;&amp;')
  })
})

describe('forwardEmailsToTelegram', () => {
  it('forwards new email messages with subject and a handoff alert', async () => {
    const db = testDb()
    const lead = insertLead(db, { name: 'Kumo Shabu', email: 'owner@kumoshabu.id' })
    const thread = db.insert(emailThreads).values({ leadId: lead.id, subject: 'Pantau ulasan', needsHuman: true }).returning().get()
    updateSettings(db, { telegramChatId: 222 })
    const tg = fakeTelegram()
    expect(await forwardEmailsToTelegram(db, tg.client)).toBe(0)
    addEmailMessage(db, { threadId: thread.id, direction: 'in', author: 'lead', subject: 'Re: Pantau ulasan', body: 'Berapa harganya?' })
    expect(await forwardEmailsToTelegram(db, tg.client, 'https://app.example')).toBe(1)
    expect(tg.sent[0].html).toContain('📧 <b>Kumo Shabu</b> · owner@kumoshabu.id')
    expect(tg.sent[0].html).toContain('<i>Re: Pantau ulasan</i>')
    expect(tg.sent[0].html).toContain('<a href="https://app.example/email">Buka Email AI</a>')
  })
})
