import type { Db } from '@/lib/db/client'
import { waAccounts, type WaAccount } from '@/lib/db/schema'

let seq = 0

/** An official number, connected, as a sync with SendWia would leave it. */
export function linkWhatsApp(
  db: Db,
  phone: string | null = '+6285717054445',
  label: string | null = null,
  extra: Partial<typeof waAccounts.$inferInsert> = {},
): WaAccount {
  return db.insert(waAccounts).values({ providerId: `acc_test${++seq}`, phone, label, status: 'connected', ...extra }).returning().get()
}
