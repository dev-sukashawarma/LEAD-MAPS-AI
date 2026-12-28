import { openSecret } from '@/lib/ai/config'
import type { Db } from '@/lib/db/client'
import type { Lead } from '@/lib/db/schema'
import { getSettings } from '@/lib/settings/repo'
import { createSendwiaApi, type SendwiaApi } from './api'

export const SENDWIA_KEY = /^swk_[A-Za-z0-9_-]{8,200}$/

const apis = new Map<string, SendwiaApi>()

/** One API client per key, so every caller shares it. */
export function sendwiaApi(apiKey: string): SendwiaApi {
  let api = apis.get(apiKey)
  if (!api) {
    api = createSendwiaApi({ apiKey })
    apis.set(apiKey, api)
  }
  return api
}

/**
 * This workspace's SendWia API, or null until a key is saved. A key set on the server is saved here for the
 * main workspace only (see server-keys.ts): another login must never send from the admin's number.
 */
export function getSendwiaApi(db: Db): SendwiaApi | null {
  const key = openSecret(getSettings(db).sendwiaApiKeyEnc)
  return key ? sendwiaApi(key) : null
}

/** Test keys (swk_test_...) accept messages but deliver none. */
export function isTestMode(db: Db): boolean {
  return openSecret(getSettings(db).sendwiaApiKeyEnc)?.startsWith('swk_test_') ?? false
}

/** The owner's own contact, added with "Tes ke nomor sendiri". */
export function isTestLead(lead: Pick<Lead, 'placeId'>): boolean {
  return lead.placeId.startsWith('test-')
}
