import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  getSettings,
  settingsConflict,
  settingsPatchSchema,
  updateSettings,
} from '@/lib/settings/repo'
import { testDb } from '../helpers/db'

describe('settings', () => {
  it('returns defaults on an empty database', () => {
    expect(getSettings(testDb())).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS).toMatchObject({
      dailyCap: 20,
      minDelaySec: 30,
      maxDelaySec: 90,
      startHour: 9,
      endHour: 17,
      globalPause: false,
    })
  })

  it('persists updates, including null, and ignores unknown keys', () => {
    const db = testDb()
    updateSettings(db, { dailyCap: 10, globalPause: true, pauseReason: 'spam limit' })
    updateSettings(db, { bogus: 1 } as never)
    let s = getSettings(db)
    expect(s.dailyCap).toBe(10)
    expect(s.globalPause).toBe(true)
    expect(s.pauseReason).toBe('spam limit')
    expect('bogus' in s).toBe(false)
    s = updateSettings(db, { pauseReason: null, globalPause: false })
    expect(s.pauseReason).toBeNull()
    expect(s.globalPause).toBe(false)
  })

  it('validates user-editable fields', () => {
    expect(settingsPatchSchema.safeParse({ dailyCap: 20, productInfo: 'We sell charcoal' }).success).toBe(true)
    expect(settingsPatchSchema.safeParse({ dailyCap: 0 }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ startHour: 25 }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ globalPause: true }).success).toBe(false)
  })
})
describe('settingsConflict', () => {
  it('rejects a min delay above the max and an empty sending window', () => {
    expect(settingsConflict({ ...DEFAULT_SETTINGS })).toBeNull()
    expect(settingsConflict({ ...DEFAULT_SETTINGS, minDelaySec: 120, maxDelaySec: 90 })).toMatch(/Jeda minimum/)
    expect(settingsConflict({ ...DEFAULT_SETTINGS, startHour: 17, endHour: 9 })).toMatch(/Jam mulai/)
  })
})
