import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { aiConfigKey, maskKey, resolveAiConfig, resolvePlacesKey } from '@/lib/ai/config'
import { encryptSecret } from '@/lib/email/secret'
import { updateSettings } from '@/lib/settings/repo'
import { testDb } from '../helpers/db'

const saved = { ...process.env }
beforeEach(() => {
  process.env.APP_USERNAME = 'admin'
  process.env.APP_PASSWORD = 'pw'
  process.env.AUTH_SECRET = 'secret-123'
})
afterEach(() => {
  process.env = { ...saved }
})

describe('resolveAiConfig', () => {
  it('is null with no saved key and no env', () => {
    expect(resolveAiConfig(testDb(), {})).toBeNull()
  })

  it('falls back to the server env', () => {
    const c = resolveAiConfig(testDb(), { AI_BASE_URL: 'http://x/v1', AI_API_KEY: 'k', AI_MODEL: 'm' })
    expect(c).toMatchObject({ source: 'env', baseUrl: 'http://x/v1', apiKey: 'k', model: 'm' })
  })

  it('prefers the customer key saved in Pengaturan, with the provider preset', () => {
    const db = testDb()
    updateSettings(db, { aiProvider: 'gemini', aiModel: 'gemini-x', aiApiKeyEnc: encryptSecret('AIza-key', 'secret-123') })
    const c = resolveAiConfig(db, { AI_BASE_URL: 'http://x/v1', AI_API_KEY: 'k' })
    expect(c).toMatchObject({ source: 'settings', provider: 'gemini', apiKey: 'AIza-key', model: 'gemini-x' })
    expect(c!.baseUrl).toContain('generativelanguage.googleapis.com')
    expect(aiConfigKey(c)).toContain('gemini-x')
  })
})

describe('resolvePlacesKey', () => {
  it('prefers the saved key over GOOGLE_PLACES_API_KEY', () => {
    const db = testDb()
    expect(resolvePlacesKey(db, { GOOGLE_PLACES_API_KEY: 'env-key' })).toBe('env-key')
    updateSettings(db, { googlePlacesApiKeyEnc: encryptSecret('saved-key', 'secret-123') })
    expect(resolvePlacesKey(db, { GOOGLE_PLACES_API_KEY: 'env-key' })).toBe('saved-key')
  })
})

describe('maskKey', () => {
  it('shows only the ends', () => {
    expect(maskKey('sk-abcdefgh1234')).toBe('sk-…1234')
    expect(maskKey(null)).toBeNull()
  })
})
