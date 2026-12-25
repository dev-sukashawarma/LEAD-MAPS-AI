import type { Db } from '@/lib/db/client'
import { connectedAccounts } from '@/lib/wa-accounts/repo'

/** A number's id, "all" for every connected number in turn, or null for the first connected one. */
export type SenderChoice = number | 'all' | null

/** The connected numbers a choice stands for; empty when none of them is connected. */
export function chosenSenders(db: Db, choice: SenderChoice): { id: number; providerId: string }[] {
  const connected = connectedAccounts(db).flatMap((a) => (a.providerId ? [{ id: a.id, providerId: a.providerId }] : []))
  if (choice === 'all') return connected
  if (choice === null) return connected.slice(0, 1)
  return connected.filter((a) => a.id === choice)
}
