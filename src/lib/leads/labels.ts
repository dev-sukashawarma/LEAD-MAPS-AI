import type { Lead } from '@/lib/db/schema'

/** How each WhatsApp status reads in the Lead Tersimpan table (and what search matches). */
export const WA_STATUS_LABELS: Record<Lead['waStatus'], string> = {
  new: 'Baru',
  queued: 'Antri chat AI',
  contacted: 'Sudah dihubungi',
  invalid: 'Bukan WA',
  skipped_landline: 'Telepon kantor',
  no_phone: 'Tanpa nomor',
}

/** Shown instead of the WhatsApp status once a lead asked us to stop. */
export const OPTED_OUT_LABEL = 'Minta berhenti'

export const KIND_LABELS: Record<Lead['kind'], string> = {
  business: 'Bisnis',
  investor: 'Investor',
}

export function waStatusLabel(lead: Pick<Lead, 'status' | 'waStatus'>): string {
  return lead.status === 'opted_out' ? OPTED_OUT_LABEL : WA_STATUS_LABELS[lead.waStatus]
}
