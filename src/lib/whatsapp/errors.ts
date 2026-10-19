import { WaApiError } from './client'

export type WaErrorAction = 'retry' | 'invalid_recipient' | 'pause_all' | 'outside_window' | 'fail'

export const RETRY_BACKOFF_MS = [60_000, 300_000, 1_800_000]
export const MAX_SEND_ATTEMPTS = 3

const PAUSE_CODES = new Set([131048, 131056, 190, 368, 131031])
const RETRY_CODES = new Set([130429, 131000, 2])

export function classifyWaError(err: unknown): WaErrorAction {
  if (!(err instanceof WaApiError)) return 'retry'
  if (err.code === 131026) return 'invalid_recipient'
  if (err.code === 131047) return 'outside_window'
  if (err.code !== undefined && PAUSE_CODES.has(err.code)) return 'pause_all'
  if (err.status >= 500 || (err.code !== undefined && RETRY_CODES.has(err.code))) return 'retry'
  return 'fail'
}