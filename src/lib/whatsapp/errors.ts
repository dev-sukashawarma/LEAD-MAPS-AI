import { SendwiaError } from '@/lib/sendwia/api'

export type WaErrorAction = 'retry' | 'invalid_recipient' | 'opted_out' | 'pause_all' | 'outside_window' | 'fail'

/** Waits after each failed try; the last one repeats. */
export const RETRY_BACKOFF_MS = [60_000, 300_000, 1_800_000]
/** About a day of half-hourly tries: an outage must not use up the leads that happen to be next. */
export const MAX_SEND_ATTEMPTS = 50
/** After a connection problem the number waits this long before trying the next lead. */
export const CONNECTION_HOLD_MS = 60_000

/** SendWia codes that would fail for every lead: stop and tell the owner instead of burning the queue. */
const PAUSE_CODES = new Set([
  'insufficient_balance',
  'spend_limit_reached',
  'official_payment_missing',
  'plan_not_eligible',
  'key_scope_invalid',
  'template_pending',
  'template_rejected',
])
const WINDOW_CODES = new Set(['official_template_only', 'messaging_window_closed'])

/** Meta's codes that hold for every lead, not one. */
const META_PAUSE_CODES = new Set([
  131048, 131056, 190, 368, 131031, // spam limit, pair rate limit, token, policy block, locked account
  131042, 141006, // no payment method
  132000, 132001, 132007, 132012, 132015, 132016, // template: wrong variables, missing, against policy, paused, disabled
])

/** What a Meta error code means for the queue; also used for failures reported after sending. */
export function classifyMetaCode(code: number | undefined): Exclude<WaErrorAction, 'retry' | 'opted_out'> {
  if (code === 131026) return 'invalid_recipient'
  if (code === 131047) return 'outside_window'
  if (code !== undefined && META_PAUSE_CODES.has(code)) return 'pause_all'
  return 'fail'
}

export function classifyWaError(err: unknown): WaErrorAction {
  if (!(err instanceof SendwiaError)) return 'retry' // network trouble or a number that is offline
  if (err.code === 'recipient_unsubscribed') return 'opted_out'
  if (WINDOW_CODES.has(err.code)) return 'outside_window'
  if (PAUSE_CODES.has(err.code)) return 'pause_all'
  const meta = classifyMetaCode(err.providerCode)
  if (meta !== 'fail') return meta
  if (err.code === 'content_blocked') return 'fail'
  // Refused key or plan; a number or template that no longer exists at SendWia.
  if (err.status === 401 || err.status === 403 || err.status === 404) return 'pause_all'
  return err.retriable ? 'retry' : 'fail'
}
