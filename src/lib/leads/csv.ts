import type { Lead } from '@/lib/db/schema'

export const WA_STATUS_LABELS: Record<string, string> = {
  new: 'Baru',
  queued: 'Antri',
  contacted: 'Sudah dihubungi',
  invalid: 'Bukan WA',
  skipped_landline: 'Telepon kantor',
  no_phone: 'Tanpa nomor',
}

export const KIND_LABELS: Record<Lead['kind'], string> = { business: 'Bisnis', investor: 'Investor' }

const HEADER = ['Nama', 'Jenis', 'Kategori', 'Kota', 'Negara', 'Telepon', 'Email', 'LinkedIn', 'Website', 'Status WA']

function cell(value: string | null | undefined): string {
  let text = value ?? ''
  // Stop spreadsheets from evaluating scraped text as a formula (plain phone numbers are safe).
  if (/^[=+\-@]/.test(text) && !/^\+\d+$/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) || text.startsWith("'") ? `"${text.replace(/"/g, '""')}"` : text
}

export function leadsToCsv(leads: Lead[]): string {
  const rows = leads.map((l) =>
    [
      l.name,
      KIND_LABELS[l.kind],
      l.category,
      l.city,
      l.country,
      l.phoneE164,
      l.email,
      l.linkedin,
      l.website,
      WA_STATUS_LABELS[l.waStatus] ?? l.waStatus,
    ]
      .map(cell)
      .join(','),
  )
  // BOM so Excel opens UTF-8 (Arabic, accented names) correctly.
  return `﻿${[HEADER.join(','), ...rows].join('\r\n')}`
}
