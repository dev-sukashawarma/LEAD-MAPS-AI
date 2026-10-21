import path from 'node:path'
import { asc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { conversations, outbox, waAccounts, type WaAccount } from '@/lib/db/schema'

/** Folder of the first WhatsApp login session; other numbers get folders next to it. */
export function defaultSessionDir(): string {
  return process.env.WA_SESSION_DIR || path.join(process.cwd(), 'data', 'wa-session')
}

export function sessionPath(account: Pick<WaAccount, 'sessionDir'>, base: string = defaultSessionDir()): string {
  return path.join(path.dirname(base), account.sessionDir)
}

/** "CS 1", else the phone number, else "Nomor 2". */
export function accountName(account: Pick<WaAccount, 'id' | 'label' | 'phone'>): string {
  return account.label?.trim() || account.phone || `Nomor ${account.id}`
}

export function listWaAccounts(db: Db): WaAccount[] {
  return db.select().from(waAccounts).orderBy(asc(waAccounts.id)).all()
}

export function connectedAccounts(db: Db): WaAccount[] {
  return listWaAccounts(db).filter((a) => a.status === 'connected')
}

/** Number used when a chat or queued message has none of its own: the first connected one. */
export function defaultAccountId(db: Db): number | null {
  return connectedAccounts(db)[0]?.id ?? null
}

/** Chats go through a WhatsApp number linked by QR: no 24-hour window applies. */
export function usesLinkedWhatsApp(db: Db): boolean {
  return connectedAccounts(db).length > 0
}

const digits = (phone: string | null | undefined) => (phone ?? '').replace(/\D/g, '')

/** The linked number with this phone, if it is one of ours. */
export function accountWithPhone(db: Db, phone: string): WaAccount | undefined {
  const wanted = digits(phone)
  return wanted ? listWaAccounts(db).find((a) => digits(a.phone) === wanted) : undefined
}

/**
 * Makes sure there is at least one number to scan. The first one keeps the login folder used
 * before multiple numbers existed, so an already linked phone stays linked.
 */
export function ensureFirstAccount(db: Db, base: string = defaultSessionDir()): void {
  if (db.select({ id: waAccounts.id }).from(waAccounts).get()) return
  db.insert(waAccounts).values({ sessionDir: path.basename(base) }).run()
}

/** A new number, waiting for its QR scan. */
export function createWaAccount(db: Db, label: string | null, now: Date = new Date()): WaAccount {
  return db
    .insert(waAccounts)
    .values({ label: label?.trim() || null, sessionDir: `wa-session-${now.getTime().toString(36)}`, command: 'connect', status: 'connecting', createdAt: now })
    .returning()
    .get()
}

/** Removes a number; its chats move to the first connected number. The worker logs it out. */
export function deleteWaAccount(db: Db, id: number): boolean {
  return db.transaction((tx) => {
    tx.update(conversations).set({ waAccountId: null }).where(eq(conversations.waAccountId, id)).run()
    tx.update(outbox).set({ waAccountId: null }).where(eq(outbox.waAccountId, id)).run()
    return tx.delete(waAccounts).where(eq(waAccounts.id, id)).run().changes > 0
  })
}

export function updateWaAccount(db: Db, id: number, patch: Partial<Omit<WaAccount, 'id' | 'sessionDir' | 'createdAt'>>): void {
  db.update(waAccounts).set(patch).where(eq(waAccounts.id, id)).run()
}

export function getWaAccount(db: Db, id: number): WaAccount | undefined {
  return db.select().from(waAccounts).where(eq(waAccounts.id, id)).get()
}
