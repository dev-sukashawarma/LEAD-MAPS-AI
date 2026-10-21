import { asc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { telegramRecipients, type TelegramRecipient } from '@/lib/db/schema'
import { getSettings, updateSettings } from '@/lib/settings/repo'

export type TelegramScope = TelegramRecipient['scope']

/**
 * Everyone who gets notifications from the bot. The single chat paired before several
 * recipients existed is carried over the first time this is read.
 */
export function listTelegramRecipients(db: Db): TelegramRecipient[] {
  const { telegramChatId, telegramChatName } = getSettings(db)
  if (telegramChatId != null) {
    addTelegramRecipient(db, telegramChatId, telegramChatName ?? `chat ${telegramChatId}`)
    updateSettings(db, { telegramChatId: null, telegramChatName: null })
  }
  return db.select().from(telegramRecipients).orderBy(asc(telegramRecipients.id)).all()
}

/** Adds a chat (or renames one already there). */
export function addTelegramRecipient(db: Db, chatId: number, name: string, now: Date = new Date()): TelegramRecipient {
  return db
    .insert(telegramRecipients)
    .values({ chatId, name, createdAt: now })
    .onConflictDoUpdate({ target: telegramRecipients.chatId, set: { name } })
    .returning()
    .get()
}

export function removeTelegramRecipient(db: Db, where: { id: number } | { chatId: number }): boolean {
  const condition = 'id' in where ? eq(telegramRecipients.id, where.id) : eq(telegramRecipients.chatId, where.chatId)
  return db.delete(telegramRecipients).where(condition).run().changes > 0
}

export function setTelegramScope(db: Db, id: number, scope: TelegramScope): boolean {
  return db.update(telegramRecipients).set({ scope }).where(eq(telegramRecipients.id, id)).run().changes > 0
}
