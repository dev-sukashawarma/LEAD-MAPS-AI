import { describe, expect, it } from 'vitest'
import {
  checkCredentials,
  createSessionToken,
  SESSION_TTL_MS,
  verifySessionToken,
} from '@/lib/auth/session'

const SECRET = 'test-secret'
const NOW = new Date('2026-10-19T08:00:00Z').getTime()

describe('session tokens', () => {
  it('round-trips the username', async () => {
    const token = await createSessionToken('admin', SECRET, NOW)
    expect(await verifySessionToken(token, SECRET, NOW + 1000)).toBe('admin')
  })

  it('rejects expired, tampered, foreign and malformed tokens', async () => {
    const token = await createSessionToken('admin', SECRET, NOW)
    expect(await verifySessionToken(token, SECRET, NOW + SESSION_TTL_MS + 1)).toBeNull()
    const [, expires, mac] = token.split('.')
    const forged = `${Buffer.from('root').toString('base64url')}.${expires}.${mac}`
    expect(await verifySessionToken(forged, SECRET, NOW)).toBeNull()
    expect(await verifySessionToken(token, 'other-secret', NOW)).toBeNull()
    expect(await verifySessionToken('garbage', SECRET, NOW)).toBeNull()
    expect(await verifySessionToken(undefined, SECRET, NOW)).toBeNull()
  })
})

describe('checkCredentials', () => {
  const config = { username: 'admin', password: 'p@ss', secret: SECRET }
  it('accepts only the exact username and password', () => {
    expect(checkCredentials({ username: 'admin', password: 'p@ss' }, config)).toBe(true)
    expect(checkCredentials({ username: 'admin', password: 'p@sS' }, config)).toBe(false)
    expect(checkCredentials({ username: 'Admin', password: 'p@ss' }, config)).toBe(false)
    expect(checkCredentials({ username: 'admin', password: '' }, config)).toBe(false)
  })
})
