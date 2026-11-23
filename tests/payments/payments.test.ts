import { createHash, createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { normalizePhone, validateBuyer } from '@/lib/payments/buyer'
import { ipaymuSignature } from '@/lib/payments/ipaymu'
import { chargePayload, mapMidtransStatus, verifyMidtransSignature } from '@/lib/payments/midtrans'
import { createOrder, findOrder, newOrderCode, PaymentConfigError, refreshOrder } from '@/lib/payments/orders'
import { testDb } from '../helpers/db'

const buyer = { name: 'Budi', email: 'budi@contoh.com', phone: '6281234567890' }
const product = { name: 'Bot Pencari Buyer', price: 99_000 }
const env = { IPAYMU_VA: '0000001234', IPAYMU_API_KEY: 'SANDBOX-KEY', MIDTRANS_SERVER_KEY: 'SB-Mid-server-x' } as unknown as NodeJS.ProcessEnv

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('buyer details', () => {
  it('normalizes Indonesian numbers', () => {
    expect(normalizePhone('0812-3456 7890')).toBe('6281234567890')
    expect(normalizePhone('+62 812 3456 7890')).toBe('6281234567890')
    expect(normalizePhone('812345')).toBeNull()
  })
  it('flags every bad field', () => {
    expect(Object.keys(validateBuyer({ name: 'a', email: 'x@', phone: '12' }))).toEqual(['name', 'email', 'phone'])
    expect(validateBuyer({ name: 'Budi', email: 'budi@contoh.com', phone: '0812 3456 7890' })).toEqual({})
  })
})

describe('iPaymu', () => {
  it('signs METHOD:VA:sha256(body):APIKEY with the API key', () => {
    const body = JSON.stringify({ a: 1 })
    const hash = createHash('sha256').update(body).digest('hex')
    const expected = createHmac('sha256', 'KEY').update(`POST:VA1:${hash}:KEY`).digest('hex')
    expect(ipaymuSignature('POST', body, { va: 'VA1', apiKey: 'KEY' })).toBe(expected)
  })

  it('creates a BCA VA order and reads its status back', async () => {
    const db = testDb()
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url)
      const headers = init?.headers as Record<string, string>
      expect(headers.signature).toBe(ipaymuSignature('POST', String(init?.body), { va: env.IPAYMU_VA!, apiKey: env.IPAYMU_API_KEY! }))
      expect(headers.timestamp).toMatch(/^\d{14}$/)
      if (u.endsWith('/api/v2/payment/direct')) {
        const sent = JSON.parse(String(init?.body))
        expect(sent).toMatchObject({ amount: 99_000, paymentMethod: 'va', paymentChannel: 'bca', notifyUrl: 'https://bot24jam.com/api/payments/ipaymu' })
        return json({ Status: 200, Success: true, Data: { TransactionId: 777, PaymentNo: '8800123456', Expired: '2026-11-24 10:00:00' } })
      }
      return json({ Status: 200, Success: true, Data: { Status: 1, StatusDesc: 'Berhasil' } })
    })

    const order = await createOrder(db, { buyer, method: 'bca', product, baseUrl: 'https://bot24jam.com' }, { env, fetch: fetchMock as typeof fetch })
    expect(order).toMatchObject({ gateway: 'ipaymu', gatewayRef: '777', payNumber: '8800123456', status: 'pending', amount: 99_000 })
    expect(order.expiresAt?.toISOString()).toBe('2026-11-24T03:00:00.000Z')

    const onPaid = vi.fn()
    const paid = await refreshOrder(db, order, { env, fetch: fetchMock as typeof fetch, now: new Date('2026-11-23T10:00:00Z'), onPaid })
    expect(paid.status).toBe('paid')
    expect(onPaid).toHaveBeenCalledOnce()
    // Already paid: no second notice, no gateway call.
    const calls = fetchMock.mock.calls.length
    await refreshOrder(db, paid, { env, fetch: fetchMock as typeof fetch, onPaid })
    expect(onPaid).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls.length).toBe(calls)
  })

  it('refuses BCA when iPaymu keys are missing', async () => {
    await expect(createOrder(testDb(), { buyer, method: 'bca', product, baseUrl: 'x' }, { env: {} as unknown as NodeJS.ProcessEnv })).rejects.toBeInstanceOf(PaymentConfigError)
  })
})

describe('Midtrans', () => {
  it('builds the right charge per method', () => {
    const order = { code: 'BPB-1', ...buyer, amount: 99_000, product: 'Bot Pencari Buyer' }
    expect(chargePayload('qris', order)).toMatchObject({ payment_type: 'qris' })
    expect(chargePayload('bni', order)).toMatchObject({ payment_type: 'bank_transfer', bank_transfer: { bank: 'bni' } })
    expect(chargePayload('permata', order)).toMatchObject({ payment_type: 'permata' })
    expect(chargePayload('mandiri', order)).toMatchObject({ payment_type: 'echannel' })
    expect(chargePayload('cimb', order).transaction_details).toEqual({ order_id: 'BPB-1', gross_amount: 99_000 })
  })

  it('stores VA, bill key and QRIS details from the charge', async () => {
    const db = testDb()
    const responses: Record<string, unknown> = {
      bri: { status_code: '201', transaction_id: 't1', va_numbers: [{ bank: 'bri', va_number: '123456789' }], expiry_time: '2026-11-24 10:00:00' },
      mandiri: { status_code: '201', transaction_id: 't2', bill_key: '998877', biller_code: '70012' },
      qris: { status_code: '201', transaction_id: 't3', qr_string: '00020101021226...' },
    }
    for (const method of ['bri', 'mandiri', 'qris'] as const) {
      const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        expect((init?.headers as Record<string, string>)['X-Override-Notification']).toBe('https://bot24jam.com/api/payments/midtrans')
        return json(responses[method])
      })
      const order = await createOrder(db, { buyer, method, product, baseUrl: 'https://bot24jam.com' }, { env, fetch: fetchMock as typeof fetch })
      expect(findOrder(db, order.code)?.gateway).toBe('midtrans')
      if (method === 'bri') expect(order.payNumber).toBe('123456789')
      if (method === 'mandiri') expect(order).toMatchObject({ payNumber: '998877', billerCode: '70012' })
      if (method === 'qris') expect(order.qrString).toContain('000201')
    }
  })

  it('reports a failed charge', async () => {
    const fetchMock = vi.fn(async () => json({ status_code: '401', status_message: 'Access denied' }, 401))
    await expect(createOrder(testDb(), { buyer, method: 'bni', product, baseUrl: 'x' }, { env, fetch: fetchMock as typeof fetch })).rejects.toThrow('Access denied')
  })

  it('verifies notification signatures', () => {
    const c = { serverKey: 'SB-Mid-server-x', production: false }
    const n = { order_id: 'BPB-1', status_code: '200', gross_amount: '99000.00' }
    const signature_key = createHash('sha512').update(`BPB-1${n.status_code}${n.gross_amount}${c.serverKey}`).digest('hex')
    expect(verifyMidtransSignature({ ...n, signature_key }, c)).toBe(true)
    expect(verifyMidtransSignature({ ...n, signature_key: 'x'.repeat(128) }, c)).toBe(false)
  })

  it('maps statuses', () => {
    expect(mapMidtransStatus('settlement')).toBe('paid')
    expect(mapMidtransStatus('capture', 'challenge')).toBe('pending')
    expect(mapMidtransStatus('expire')).toBe('expired')
    expect(mapMidtransStatus('deny')).toBe('failed')
    expect(mapMidtransStatus('pending')).toBe('pending')
  })
})

it('order codes look like BPB-XXXXXXXX', () => {
  expect(newOrderCode()).toMatch(/^BPB-[A-Z2-9]{8}$/)
})
