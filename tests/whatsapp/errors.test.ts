import { describe, expect, it } from 'vitest'
import { SendwiaError } from '@/lib/sendwia/api'
import { classifyMetaCode, classifyWaError } from '@/lib/whatsapp/errors'

const err = (status: number, code: string, { retriable = false, meta }: { retriable?: boolean; meta?: number } = {}) =>
  new SendwiaError(status, code, code, retriable, null, null, meta)

describe('classifyWaError', () => {
  it.each([
    // Everything stops: the next lead would fail the same way, also when SendWia calls it retriable.
    [err(422, 'insufficient_balance'), 'pause_all'],
    [err(422, 'spend_limit_reached', { retriable: true }), 'pause_all'],
    [err(409, 'official_payment_missing'), 'pause_all'],
    [err(403, 'plan_not_eligible'), 'pause_all'],
    [err(403, 'key_scope_invalid'), 'pause_all'],
    [err(422, 'template_pending', { retriable: true }), 'pause_all'],
    [err(422, 'template_rejected'), 'pause_all'],
    [err(401, 'http_401'), 'pause_all'],
    [err(403, 'http_403'), 'pause_all'],
    // Only this lead.
    [err(422, 'recipient_unsubscribed'), 'opted_out'],
    [err(422, 'official_template_only'), 'outside_window'],
    [err(422, 'messaging_window_closed'), 'outside_window'],
    [err(403, 'content_blocked'), 'fail'],
    [err(400, 'invalid_request'), 'fail'],
    // Meta's own code decides when SendWia's says little.
    [err(502, 'channel_send_failed', { retriable: true, meta: 131026 }), 'invalid_recipient'],
    [err(422, 'send_failed', { meta: 131047 }), 'outside_window'],
    [err(422, 'send_failed', { meta: 131048 }), 'pause_all'],
    [err(422, 'send_failed', { meta: 141006 }), 'pause_all'],
    [err(422, 'send_failed', { meta: 132001 }), 'pause_all'],
    [err(422, 'send_failed', { meta: 132015 }), 'pause_all'],
    [err(404, 'template_not_found'), 'pause_all'],
    // May work later.
    [err(429, 'rate_limited', { retriable: true }), 'retry'],
    [err(503, 'http_503', { retriable: true }), 'retry'],
    [new TypeError('fetch failed'), 'retry'],
    [new Error('Nomor WhatsApp CS 1 sedang tidak terhubung'), 'retry'],
  ])('%s -> %s', (error, action) => {
    expect(classifyWaError(error)).toBe(action)
  })
})

describe('classifyMetaCode', () => {
  it('reads codes of failures reported after sending', () => {
    expect([131026, 131047, 131042, 131031, 368, 190, 131000, undefined].map(classifyMetaCode)).toEqual([
      'invalid_recipient',
      'outside_window',
      'pause_all',
      'pause_all',
      'pause_all',
      'pause_all',
      'fail',
      'fail',
    ])
  })
})
