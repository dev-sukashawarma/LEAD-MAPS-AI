import { and, asc, eq } from 'drizzle-orm'
import QRCode from 'qrcode'
import type { Db } from '@/lib/db/client'
import { finishCampaignIfEmpty } from '@/lib/campaigns/repo'
import { conversations, leads, outbox, waAccounts, type WaAccount } from '@/lib/db/schema'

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

/** Replies in chats on this number (empty: the first connected one) leave through its linked device. */
export function replyLinkReady(db: Db, id: number | null): boolean {
  const account = id === null ? connectedAccounts(db)[0] : getWaAccount(db, id)
  return account?.status === 'connected' && account.linkStatus === 'connected' && linkAlive(account)
}

/** The worker reports a connected device every 15 seconds. */
const LINK_ALIVE_MS = 60_000
const linkAlive = (a: WaAccount) => a.linkSeenAt !== null && Date.now() - a.linkSeenAt.getTime() < LINK_ALIVE_MS

const digits = (phone: string | null | undefined) => (phone ?? '').replace(/\D/g, '')

/** Our own number with this phone, if it is one of ours. */
export function accountWithPhone(db: Db, phone: string): WaAccount | undefined {
  const wanted = digits(phone)
  return wanted ? listWaAccounts(db).find((a) => digits(a.phone) === wanted) : undefined
}

/**
 * Forgets a number that is no longer used; its chats keep their history. Openers still waiting for it go
 * back to the lead list instead of leaving from a number nobody chose.
 */
export function deleteWaAccount(db: Db, id: number): boolean {
  return db.transaction((tx) => {
    tx.update(conversations).set({ waAccountId: null }).where(eq(conversations.waAccountId, id)).run()
    const waiting = tx
      .select({ id: outbox.id, leadId: outbox.leadId, campaignId: outbox.campaignId })
      .from(outbox)
      .where(and(eq(outbox.waAccountId, id), eq(outbox.status, 'pending')))
      .all()
    if (waiting.length > 0) {
      tx.delete(outbox).where(and(eq(outbox.waAccountId, id), eq(outbox.status, 'pending'))).run()
      for (const { leadId } of waiting) {
        tx.update(leads).set({ waStatus: 'new' }).where(and(eq(leads.id, leadId), eq(leads.waStatus, 'queued'))).run()
      }
      for (const campaignId of new Set(waiting.map((w) => w.campaignId))) finishCampaignIfEmpty(tx as unknown as Db, campaignId)
    }
    tx.update(outbox).set({ waAccountId: null }).where(eq(outbox.waAccountId, id)).run()
    return tx.delete(waAccounts).where(eq(waAccounts.id, id)).run().changes > 0
  })
}

export function updateWaAccount(db: Db, id: number, patch: Partial<Omit<WaAccount, 'id' | 'createdAt'>>): void {
  db.update(waAccounts).set(patch).where(eq(waAccounts.id, id)).run()
}

export function getWaAccount(db: Db, id: number): WaAccount | undefined {
  return db.select().from(waAccounts).where(eq(waAccounts.id, id)).get()
}

/** What the WhatsApp AI page shows for a number. */
export type WaAccountView = {
  id: number
  name: string
  label: string | null
  phone: string | null
  status: WaAccount['status']
  error: string | null
  /** From the old QR login: never sends again, can be removed. */
  legacy: boolean
  /** The linked device that sends replies. `qr` is an image while it waits for the scan. */
  link: { status: WaAccount['linkStatus']; qr: string | null; error: string | null }
}

export async function accountView(a: WaAccount): Promise<WaAccountView> {
  const qr = a.linkStatus === 'qr' && a.linkQr ? await QRCode.toDataURL(a.linkQr, { margin: 1, width: 280 }) : null
  return {
    link:
      a.linkStatus === 'connected' && !linkAlive(a)
        ? { status: 'connecting', qr: null, error: 'Worker tidak merespons. Sementara ini balasan manual lewat SendWia dan bisa berbayar; AI menunggu worker jalan lagi.' }
        : { status: a.linkStatus, qr, error: a.linkError },
    id: a.id, name: accountName(a), label: a.label, phone: a.phone, status: a.status, error: a.error, legacy: a.providerId === null }
}
