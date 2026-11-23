import { localHour } from '@/lib/queue/schedule'
import { PlacesApiError } from './client'

export type SearchErrorInfo = { title: string; detail: string }

const HOUR_MS = 60 * 60_000
const wibTime = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' })

/** Google's per-day quotas reset at midnight Pacific time. */
export function nextQuotaReset(now: Date = new Date()): Date {
  const start = Math.ceil(now.getTime() / HOUR_MS) * HOUR_MS
  for (let i = 0; i <= 48; i++) {
    const candidate = new Date(start + i * HOUR_MS)
    if (localHour(candidate, 'America/Los_Angeles') === 0) return candidate
  }
  return new Date(now.getTime() + 24 * HOUR_MS)
}

/** Turns a failed search into a short message for the user; raw API errors stay in the logs. */
export function describeSearchError(err: unknown, now: Date = new Date()): SearchErrorInfo {
  if (err instanceof PlacesApiError) {
    const body = err.message
    if (err.status === 429 && /per day/i.test(body)) {
      return {
        title: 'Kuota pencarian Google hari ini sudah habis',
        detail: `Pencarian bisa dipakai lagi mulai pukul ${wibTime.format(nextQuotaReset(now))} WIB. Untuk menambah kuota, buka Google Cloud Console → Places API (New) → Quotas, lalu naikkan "SearchTextRequest per day".`,
      }
    }
    if (err.status === 429) {
      return {
        title: 'Terlalu banyak pencarian dalam waktu singkat',
        detail: 'Tunggu sekitar satu menit, lalu jalankan pencarian lagi.',
      }
    }
    if (/API key not valid/i.test(body)) {
      return { title: 'API key Google tidak valid', detail: 'Buka Pengaturan → Kunci API, periksa API key Google Places, lalu tekan Tes.' }
    }
    if (err.status === 403 || err.status === 401) {
      return {
        title: 'API key Google ditolak',
        detail: 'Pastikan Places API (New) aktif di project Google Cloud, billing tersambung, dan API key boleh memakai Places API (New).',
      }
    }
    if (err.status >= 500) {
      return { title: 'Layanan Google sedang bermasalah', detail: 'Coba jalankan pencarian lagi beberapa menit lagi.' }
    }
    return { title: 'Pencarian ditolak Google', detail: 'Periksa kata kunci dan lokasi, lalu coba lagi.' }
  }
  if (err instanceof TypeError) {
    return { title: 'Tidak bisa terhubung ke Google', detail: 'Periksa koneksi internet server, lalu coba lagi.' }
  }
  return { title: 'Pencarian gagal', detail: err instanceof Error ? err.message : 'Coba jalankan pencarian lagi.' }
}
