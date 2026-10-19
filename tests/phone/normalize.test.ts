import { describe, expect, it } from 'vitest'
import { normalizePhone } from '@/lib/phone/normalize'

describe('normalizePhone', () => {
  it('normalizes an international US number', () => {
    expect(normalizePhone('+1 650-253-0000', 'US')).toEqual({
      e164: '+16502530000',
      type: 'fixed_line_or_mobile',
    })
  })

  it('uses the country for national numbers', () => {
    expect(normalizePhone('0812-3456-7890', 'ID')).toEqual({
      e164: '+6281234567890',
      type: 'mobile',
    })
  })

  it('detects UAE mobile and landline numbers', () => {
    expect(normalizePhone('+971 50 123 4567', 'AE').type).toBe('mobile')
    expect(normalizePhone('04 234 5678', 'AE')).toEqual({
      e164: '+97142345678',
      type: 'fixed_line',
    })
  })

  it('returns null for missing or invalid numbers', () => {
    expect(normalizePhone(null, 'US')).toEqual({ e164: null, type: 'unknown' })
    expect(normalizePhone('12', 'US')).toEqual({ e164: null, type: 'unknown' })
  })
})