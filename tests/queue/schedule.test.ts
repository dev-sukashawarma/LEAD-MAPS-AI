import { describe, expect, it } from 'vitest'
import {
  isWithinWorkingHours,
  localHour,
  nextWorkingStart,
  pickDelayMs,
} from '@/lib/queue/schedule'

const rules = { minDelaySec: 30, maxDelaySec: 90, startHour: 9, endHour: 17 }

describe('schedule', () => {
  it('computes the local hour in a timezone', () => {
    expect(localHour(new Date('2026-10-19T12:00:00Z'), 'Asia/Dubai')).toBe(16)
    expect(localHour(new Date('2026-10-19T12:00:00Z'), 'America/New_York')).toBe(8)
  })

  it('checks working hours with an exclusive end', () => {
    expect(isWithinWorkingHours(new Date('2026-10-19T06:00:00Z'), 'Asia/Dubai', rules)).toBe(true) // 10:00
    expect(isWithinWorkingHours(new Date('2026-10-19T03:00:00Z'), 'Asia/Dubai', rules)).toBe(false) // 07:00
    expect(isWithinWorkingHours(new Date('2026-10-19T13:00:00Z'), 'Asia/Dubai', rules)).toBe(false) // 17:00
    expect(isWithinWorkingHours(new Date('2026-10-19T03:00:00Z'), null, rules)).toBe(true)
  })

  it('finds the next working start', () => {
    // 07:00 Dubai -> 09:00 Dubai the same day
    expect(nextWorkingStart(new Date('2026-10-19T03:00:00Z'), 'Asia/Dubai', rules).toISOString()).toBe(
      '2026-10-19T05:00:00.000Z',
    )
    // 18:10 Dubai -> 09:00 Dubai the next day
    expect(nextWorkingStart(new Date('2026-10-19T14:10:00Z'), 'Asia/Dubai', rules).toISOString()).toBe(
      '2026-10-20T05:00:00.000Z',
    )
  })

  it('picks a delay within the configured range', () => {
    expect(pickDelayMs(rules, () => 0)).toBe(30_000)
    expect(pickDelayMs(rules, () => 1)).toBe(90_000)
    expect(pickDelayMs(rules, () => 0.5)).toBe(60_000)
  })
})