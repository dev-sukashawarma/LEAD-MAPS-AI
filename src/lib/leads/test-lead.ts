import { eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { conversations, emailOutbox, emailThreads, leads, optOuts, outbox, type Lead } from '@/lib/db/schema'
import { normalizePhone } from '@/lib/phone/normalize'
import { getSettings } from '@/lib/settings/repo'

export type TestLeadInput = { name?: string | null; phone?: string | null; email?: string | null }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Adds the owner's own number or address as a lead, so WhatsApp AI and Email AI can be tried
 * end to end. Adding the same contact again resets it (chat, queue, opt-out) for a fresh test.
 */
export function addTestLead(db: Db, input: TestLeadInput): { ok: true; lead: Lead } | { ok: false; error: string } {
  const phoneRaw = input.phone?.trim() || null
  const email = input.email?.trim().toLowerCase() || null
  if (!phoneRaw && !email) return { ok: false, error: 'Isi nomor WhatsApp atau email untuk dites' }
  if (email && !EMAIL.test(email)) return { ok: false, error: 'Alamat email tidak valid' }

  let phone: ReturnType<typeof normalizePhone> | null = null
  if (phoneRaw) {
    phone = normalizePhone(phoneRaw, 'ID')
    if (!phone.e164) return { ok: false, error: 'Nomor WhatsApp tidak valid. Contoh: 0812 3456 7890' }
    const linked = getSettings(db).waLinkPhone
    if (linked && linked.replace(/\D/g, '') === phone.e164.replace(/\D/g, '')) {
      return { ok: false, error: 'Itu nomor WhatsApp yang tersambung ke aplikasi. Pakai nomor lain, misalnya nomor pribadimu.' }
    }
  }

  const placeId = `test-${phone?.e164 ?? email}`
  const name = input.name?.trim() || 'Tes (nomor sendiri)'
  return db.transaction((tx) => {
    const existing = tx.select().from(leads).where(eq(leads.placeId, placeId)).get()
    if (existing) {
      // Start over: forget the earlier test chat so the AI opens again.
      tx.delete(outbox).where(eq(outbox.leadId, existing.id)).run()
      tx.delete(conversations).where(eq(conversations.leadId, existing.id)).run()
      tx.delete(emailOutbox).where(eq(emailOutbox.leadId, existing.id)).run()
      tx.delete(emailThreads).where(eq(emailThreads.leadId, existing.id)).run()
    }
    if (phone?.e164) tx.delete(optOuts).where(eq(optOuts.phoneE164, phone.e164)).run()

    const values = {
      name,
      country: 'ID',
      city: 'Jakarta',
      category: 'Lead uji',
      kind: 'business' as const,
      phoneE164: phone?.e164 ?? null,
      phoneType: phone?.type ?? 'unknown',
      email,
      waStatus: phone?.e164 ? ('new' as const) : ('no_phone' as const),
      emailStatus: 'new' as const,
      status: 'active' as const,
      intent: null,
      about: 'Lead uji untuk mencoba AI ke nomor atau email sendiri.',
    }
    const lead = existing
      ? tx.update(leads).set(values).where(eq(leads.id, existing.id)).returning().get()
      : tx.insert(leads).values({ placeId, ...values }).returning().get()
    return { ok: true as const, lead }
  })
}
