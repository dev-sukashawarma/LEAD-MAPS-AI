import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { parseWebhook, verifyChallenge, verifySignature } from '@/lib/whatsapp/webhook'

const sign = (body: string, secret: string) =>
  'sha256=' + createHmac('sha256', secret).update(body).digest('hex')

describe('verifySignature', () => {
  const body = '{"object":"whatsapp_business_account"}'
  it('accepts a valid signature', () => {
    expect(verifySignature(body, sign(body, 'secret'), 'secret')).toBe(true)
  })
  it('rejects wrong, malformed or missing signatures', () => {
    expect(verifySignature(body, sign(body, 'other'), 'secret')).toBe(false)
    expect(verifySignature(body, 'sha256=zz', 'secret')).toBe(false)
    expect(verifySignature(body, null, 'secret')).toBe(false)
  })
})

describe('verifyChallenge', () => {
  it('returns the challenge only for a matching token', () => {
    const ok = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vt', 'hub.challenge': '123' })
    expect(verifyChallenge(ok, 'vt')).toBe('123')
    expect(verifyChallenge(ok, 'other')).toBeNull()
    expect(verifyChallenge(new URLSearchParams({ 'hub.verify_token': 'vt' }), 'vt')).toBeNull()
  })
})

describe('parseWebhook', () => {
  it('extracts messages and statuses', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                messages: [
                  { from: '971501234567', id: 'wamid.in1', timestamp: '1760860800', type: 'text', text: { body: 'Hi, price?' } },
                  { from: '971501234567', id: 'wamid.in2', timestamp: '1760860801', type: 'button', button: { text: 'Interested' } },
                  { from: '971501234567', id: 'wamid.in3', timestamp: '1760860802', type: 'image', image: { id: 'm1' } },
                ],
                statuses: [
                  { id: 'wamid.out1', status: 'delivered', recipient_id: '971501234567' },
                  { id: 'wamid.out2', status: 'failed', errors: [{ code: 131026 }] },
                  { id: 'wamid.out3', status: 'deleted' },
                ],
              },
            },
          ],
        },
      ],
    }
    expect(parseWebhook(payload)).toEqual([
      { kind: 'message', from: '971501234567', waMessageId: 'wamid.in1', body: 'Hi, price?', timestamp: 1760860800000 },
      { kind: 'message', from: '971501234567', waMessageId: 'wamid.in2', body: 'Interested', timestamp: 1760860801000 },
      { kind: 'message', from: '971501234567', waMessageId: 'wamid.in3', body: '[image]', timestamp: 1760860802000 },
      { kind: 'status', waMessageId: 'wamid.out1', status: 'delivered' },
      { kind: 'status', waMessageId: 'wamid.out2', status: 'failed', errorCode: 131026 },
    ])
  })

  it('returns an empty list for unrelated payloads', () => {
    expect(parseWebhook(null)).toEqual([])
    expect(parseWebhook({ entry: [{ changes: [{ value: {} }] }] })).toEqual([])
  })
})