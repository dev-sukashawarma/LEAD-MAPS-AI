import { describe, expect, it } from 'vitest'
import { PlacesApiError } from '@/lib/places/client'
import { describeSearchError, nextQuotaReset } from '@/lib/places/errors'

const DAILY = JSON.stringify({
  error: {
    code: 429,
    message: "Quota exceeded for quota metric 'SearchTextRequest' and limit 'SearchTextRequest per day' of service 'places.googleapis.com'",
    status: 'RESOURCE_EXHAUSTED',
  },
})
// 09:24 WIB on 20 Oct 2026 = 19:24 PDT on 19 Oct; the quota resets at 00:00 PDT = 14:00 WIB.
const NOW = new Date('2026-10-20T02:24:00Z')

describe('nextQuotaReset', () => {
  it('is the next midnight in Pacific time', () => {
    expect(nextQuotaReset(NOW).toISOString()).toBe('2026-10-20T07:00:00.000Z')
  })
})

describe('describeSearchError', () => {
  it('explains an exhausted daily quota with the reset time in WIB', () => {
    expect(describeSearchError(new PlacesApiError(429, DAILY), NOW)).toEqual({
      title: 'Kuota pencarian Google hari ini sudah habis',
      detail:
        'Pencarian bisa dipakai lagi mulai pukul 14.00 WIB. Untuk menambah kuota, buka Google Cloud Console → Places API (New) → Quotas, lalu naikkan "SearchTextRequest per day".',
    })
  })

  it('explains short-term rate limits, rejected keys and other failures', () => {
    expect(describeSearchError(new PlacesApiError(429, '{"error":{"status":"RESOURCE_EXHAUSTED","message":"per minute"}}'), NOW).title).toBe(
      'Terlalu banyak pencarian dalam waktu singkat',
    )
    expect(describeSearchError(new PlacesApiError(403, '{"error":{"status":"PERMISSION_DENIED"}}'), NOW).title).toBe(
      'API key Google ditolak',
    )
    expect(describeSearchError(new PlacesApiError(400, '{"error":{"message":"API key not valid. Please pass a valid API key."}}'), NOW).title).toBe(
      'API key Google tidak valid',
    )
    expect(describeSearchError(new TypeError('fetch failed'), NOW).title).toBe('Tidak bisa terhubung ke Google')
    expect(describeSearchError(new Error('Kota "X" tidak ditemukan'), NOW)).toEqual({
      title: 'Pencarian gagal',
      detail: 'Kota "X" tidak ditemukan',
    })
  })
})
