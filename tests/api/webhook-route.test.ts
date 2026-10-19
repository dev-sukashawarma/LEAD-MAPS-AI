import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { GET, POST } from '@/app/api/webhook/whatsapp/route'

const SECRET = 'test-secret'
const VERIFY_TOKEN = 'test-verify-token'

const sign = (body: string, secret: string) =>
  'sha256=' + createHmac('sha256', secret).update(body).digest('hex')

describe('webhook API route', () => {
  it('handles verification challenge on GET', async () => {
    process.env.WA_VERIFY_TOKEN = VERIFY_TOKEN
    const url = `http://localhost/api/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=12345`
    const req = new Request(url, { method: 'GET' })
    const res = await GET(req)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('12345')
  })

  it('rejects invalid token on GET', async () => {
    process.env.WA_VERIFY_TOKEN = VERIFY_TOKEN
    const url = `http://localhost/api/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345`
    const req = new Request(url, { method: 'GET' })
    const res = await GET(req)
    expect(res.status).toBe(403)
  })

  it('rejects invalid signature on POST', async () => {
    process.env.WA_APP_SECRET = SECRET
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [] })
    const req = new Request('http://localhost/api/webhook/whatsapp', {
      method: 'POST',
      headers: { 'X-Hub-Signature-256': 'sha256=invalid' },
      body,
    })
    const res = await POST(req)
    expect(res.status).toBe(401)
  })

  it('accepts valid webhook event on POST', async () => {
    process.env.WA_APP_SECRET = SECRET
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [] })
    const req = new Request('http://localhost/api/webhook/whatsapp', {
      method: 'POST',
      headers: { 'X-Hub-Signature-256': sign(body, SECRET) },
      body,
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
  })
})