import { vi } from 'vitest'

export const TEST_SECRET = 'test-auth-secret'

/** A configured login: without one no key can be stored. Undo with vi.unstubAllEnvs(). */
export function stubLogin() {
  vi.stubEnv('APP_USERNAME', 'admin')
  vi.stubEnv('APP_PASSWORD', 'test-password')
  vi.stubEnv('AUTH_SECRET', TEST_SECRET)
  // The app's own address must come from the test, never from the machine.
  vi.stubEnv('APP_URL', undefined)
}
