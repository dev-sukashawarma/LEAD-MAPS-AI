import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  getSettings,
  publicSettings,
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

describe('publicSettings', () => {
  it('leaves every stored key and secret on the server', () => {
    const db = testDb()
    const secrets = {
      aiApiKeyEnc: 'v1:SEALED-ai',
      googlePlacesApiKeyEnc: 'v1:SEALED-places',
      sendwiaApiKeyEnc: 'v1:SEALED-sendwia',
      sendwiaWebhook: { id: 'wbs_1', url: 'https://app.example/api/webhook/sendwia/main', secretEnc: 'v1:SEALED-webhook' },
      chatgercep: { url: 'https://chatgercep.com', keyEnc: 'v1:SEALED-chatgercep', wa: '628111', label: 'Toko' },
    }
    const shown = publicSettings(updateSettings(db, { ...secrets, dailyCap: 7, sendwiaLastError: 'Saldo tidak cukup' }))
    expect(JSON.stringify(shown)).not.toMatch(/SEALED|wbs_1/)
    for (const key of Object.keys(secrets)) expect(shown).not.toHaveProperty(key)
    expect(shown).toMatchObject({ dailyCap: 7, sendwiaLastError: 'Saldo tidak cukup' })
  })

  it('does not let the settings form write SendWia or ChatGercep fields', () => {
    for (const patch of [{ sendwiaApiKeyEnc: 'x' }, { sendwiaWebhook: null }, { sendwiaInboundSince: 0 }, { chatgercep: null }, { chatgercepLastError: 'x' }]) {
      expect(settingsPatchSchema.safeParse(patch).success).toBe(false)
    }
    expect(settingsPatchSchema.safeParse({ splitReplies: true }).success).toBe(true)
    expect(DEFAULT_SETTINGS.splitReplies).toBe(false)
  })
})

describe('settingsConflict', () => {
  it('rejects a min delay above the max and an empty sending window', () => {
    expect(settingsConflict({ ...DEFAULT_SETTINGS })).toBeNull()
    expect(settingsConflict({ ...DEFAULT_SETTINGS, minDelaySec: 120, maxDelaySec: 90 })).toMatch(/Jeda minimum/)
    expect(settingsConflict({ ...DEFAULT_SETTINGS, startHour: 17, endHour: 9 })).toMatch(/Jam mulai/)
  })
})
