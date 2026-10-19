import { describe, expect, it } from 'vitest'
import { WaApiError } from '@/lib/whatsapp/client'
import { classifyWaError } from '@/lib/whatsapp/errors'

const wa = (status: number, code?: number) => new WaApiError(status, code, 'x')

describe('classifyWaError', () => {
  it.each([
    [wa(400, 131026), 'invalid_recipient'],
    [wa(400, 131047), 'outside_window'],
    [wa(400, 131048), 'pause_all'],
    [wa(400, 131056), 'pause_all'],
    [wa(401, 190), 'pause_all'],
    [wa(403, 368), 'pause_all'],
    [wa(403, 131031), 'pause_all'],
    [wa(429, 130429), 'retry'],
    [wa(500, 131000), 'retry'],
    [wa(503), 'retry'],
    [wa(400, 132001), 'fail'],
    [new TypeError('fetch failed'), 'retry'],
  ])('%s -> %s', (err, action) => {
    expect(classifyWaError(err)).toBe(action)
  })
})