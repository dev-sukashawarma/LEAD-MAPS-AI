import { afterEach, describe, expect, it } from 'vitest'
import { requireEnv } from '@/lib/env'

describe('requireEnv', () => {
  afterEach(() => {
    delete process.env.LEADMAP_TEST_VAR
  })

  it('returns the value when set', () => {
    process.env.LEADMAP_TEST_VAR = 'abc'
    expect(requireEnv('LEADMAP_TEST_VAR')).toBe('abc')
  })

  it('throws a clear error when missing', () => {
    expect(() => requireEnv('LEADMAP_TEST_VAR')).toThrow('Missing environment variable LEADMAP_TEST_VAR')
  })
})
