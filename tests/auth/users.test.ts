import { describe, expect, it } from 'vitest'
import { createAppUser, deleteAppUser, findAppUser, hashPassword, listAppUsers, setAppUserPassword, verifyPassword } from '@/lib/auth/users'
import { processTelegramUpdates } from '@/lib/telegram/monitor'
import { listTelegramRecipients } from '@/lib/telegram/recipients'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import type { TelegramClient, TelegramUpdate } from '@/lib/telegram/client'
import { testDb } from '../helpers/db'

describe('extra logins', () => {
  it('stores only a salted hash and checks passwords against it', () => {
    const hash = hashPassword('rahasia-123')
    expect(hash).not.toContain('rahasia-123')
    expect(hash).not.toBe(hashPassword('rahasia-123')) // salted
    expect(verifyPassword('rahasia-123', hash)).toBe(true)
    expect(verifyPassword('rahasia-124', hash)).toBe(false)
    expect(verifyPassword('x', 'plain')).toBe(false)
  })

  it('creates logins with their own workspace and validates them', () => {
    const db = testDb()
    expect(createAppUser(db, { username: 'SukaShawarma', password: 'panjang-sekali' })).toMatchObject({
      ok: true,
      user: { username: 'sukashawarma', workspace: 'sukashawarma' },
    })
    expect(createAppUser(db, { username: 'sukashawarma', password: 'panjang-sekali' })).toMatchObject({ ok: false })
    expect(createAppUser(db, { username: 'admin', password: 'panjang-sekali' }, ['admin'])).toMatchObject({ ok: false })
    expect(createAppUser(db, { username: 'main', password: 'panjang-sekali' })).toMatchObject({ ok: false })
    expect(createAppUser(db, { username: 'a b', password: 'panjang-sekali' })).toMatchObject({ ok: false })
    expect(createAppUser(db, { username: 'outlet2', password: 'pendek' })).toMatchObject({ ok: false })

    const user = findAppUser(db, ' SUKASHAWARMA ')!
    expect(setAppUserPassword(db, user.id, 'password-baru-1')).toEqual({ ok: true })
    expect(verifyPassword('password-baru-1', findAppUser(db, 'sukashawarma')!.passwordHash)).toBe(true)
    expect(listAppUsers(db).map((u) => u.username)).toEqual(['sukashawarma'])
    expect(deleteAppUser(db, user.id)).toBe(true)
    expect(findAppUser(db, 'sukashawarma')).toBeUndefined()
  })
})

describe('one Telegram bot for several workspaces', () => {
  it('reads updates once and routes invites and /stop to the right workspace', async () => {
    const main = testDb()
    const shawarma = testDb()
    updateSettings(main, { telegramBotUsername: 'bot', telegramLinkCode: '111111' })
    updateSettings(shawarma, { telegramBotUsername: 'bot', telegramLinkCode: '222222' })
    const updates: TelegramUpdate[] = [
      { update_id: 1, message: { chat: { id: 10, first_name: 'Akbar' }, text: '/start 222222' } },
      { update_id: 2, message: { chat: { id: 20, first_name: 'Yusuf' }, text: '/start 111111' } },
      { update_id: 3, message: { chat: { id: 10, first_name: 'Akbar' }, text: '/stop' } },
    ]
    const sent: number[] = []
    const tg: TelegramClient = {
      getMe: async () => ({ username: 'bot' }),
      getUpdates: async (offset) => updates.filter((u) => u.update_id >= offset),
      sendMessage: async (chatId) => void sent.push(chatId),
    }
    await processTelegramUpdates([main, shawarma], tg)
    expect(listTelegramRecipients(main).map((r) => r.chatId)).toEqual([20])
    expect(listTelegramRecipients(shawarma).map((r) => r.chatId)).toEqual([]) // joined, then /stop
    expect(getSettings(main).telegramUpdateOffset).toBe(4)
    expect(sent).toEqual([10, 20, 10])
  })
})
