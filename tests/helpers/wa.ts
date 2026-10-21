import type { Db } from '@/lib/db/client'
import { waAccounts, type WaAccount } from '@/lib/db/schema'

let seq = 0

/** A WhatsApp number linked by QR and connected, as the worker would leave it. */
export function linkWhatsApp(db: Db, phone: string | null = '+6285717054445', label: string | null = null): WaAccount {
  return db.insert(waAccounts).values({ sessionDir: `wa-session-test-${++seq}`, phone, label, status: 'connected' }).returning().get()
}
