import { createHash, createHmac } from 'node:crypto'

/**
 * iPaymu API v2 (https://docs.ipaymu.com): Direct Payment for BCA Virtual Account.
 * Every request is signed: HMAC-SHA256(key = API key) over "METHOD:VA:sha256(body):APIKEY".
 */
export type IpaymuConfig = { va: string; apiKey: string; production: boolean }

export function ipaymuConfig(env: NodeJS.ProcessEnv = process.env): IpaymuConfig | null {
  if (!env.IPAYMU_VA || !env.IPAYMU_API_KEY) return null
  return { va: env.IPAYMU_VA.trim(), apiKey: env.IPAYMU_API_KEY.trim(), production: env.IPAYMU_PRODUCTION === 'true' }
}

const baseUrl = (c: IpaymuConfig) => (c.production ? 'https://my.ipaymu.com' : 'https://sandbox.ipaymu.com')

export function ipaymuSignature(method: 'POST' | 'GET', body: string, c: Pick<IpaymuConfig, 'va' | 'apiKey'>): string {
  const bodyHash = createHash('sha256').update(body).digest('hex').toLowerCase()
  return createHmac('sha256', c.apiKey).update(`${method}:${c.va}:${bodyHash}:${c.apiKey}`).digest('hex')
}

/** "20261123153045" in Jakarta time, the timestamp header iPaymu expects. */
function timestamp(now = new Date()): string {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(now)
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? ''
  return `${v('year')}${v('month')}${v('day')}${v('hour')}${v('minute')}${v('second')}`
}

type IpaymuResponse<T> = { Status?: number; Success?: boolean; Message?: string; Data?: T }

async function call<T>(c: IpaymuConfig, path: string, payload: Record<string, unknown>, fetchImpl: typeof fetch): Promise<T> {
  // Sign exactly the string that is sent.
  const body = JSON.stringify(payload)
  const res = await fetchImpl(`${baseUrl(c)}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      va: c.va,
      signature: ipaymuSignature('POST', body, c),
      timestamp: timestamp(),
    },
    body,
  })
  const data = (await res.json().catch(() => ({}))) as IpaymuResponse<T>
  if (!res.ok || data.Status !== 200 || !data.Data) {
    throw new Error(`iPaymu: ${data.Message || `HTTP ${res.status}`}`)
  }
  return data.Data
}

/** "2026-11-23 23:59:59" (Jakarta time) → Date. */
function jakartaDate(text: string | undefined): Date | null {
  if (!text) return null
  const d = new Date(`${text.replace(' ', 'T')}+07:00`)
  return Number.isNaN(d.getTime()) ? null : d
}

export type BcaVa = { transactionId: string; vaNumber: string; expiresAt: Date | null }

export async function createBcaVa(
  c: IpaymuConfig,
  order: { code: string; name: string; email: string; phone: string; amount: number; product: string },
  notifyUrl: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<BcaVa> {
  const data = await call<{ TransactionId?: number | string; PaymentNo?: string; Expired?: string }>(
    c,
    '/api/v2/payment/direct',
    {
      name: order.name,
      phone: order.phone,
      email: order.email,
      amount: order.amount,
      notifyUrl,
      referenceId: order.code,
      paymentMethod: 'va',
      paymentChannel: 'bca',
      // The merchant absorbs the fee: the buyer pays exactly the listed price.
      feeDirection: 'MERCHANT',
      comments: order.product,
      product: [order.product],
      qty: [1],
      price: [order.amount],
    },
    fetchImpl,
  )
  if (!data.PaymentNo || data.TransactionId == null) throw new Error('iPaymu: nomor VA tidak diterima')
  return { transactionId: String(data.TransactionId), vaNumber: data.PaymentNo, expiresAt: jakartaDate(data.Expired) }
}

export type GatewayStatus = 'pending' | 'paid' | 'expired' | 'failed'

/** Asks iPaymu for the transaction's current status (1 berhasil, 0 pending, -2 expired). */
export async function ipaymuStatus(c: IpaymuConfig, transactionId: string, fetchImpl: typeof fetch = globalThis.fetch): Promise<GatewayStatus> {
  const data = await call<{ Status?: number | string }>(c, '/api/v2/transaction', { transactionId: Number(transactionId) }, fetchImpl)
  const status = Number(data.Status)
  if (status === 1 || status === 6) return 'paid'
  if (status === -2) return 'expired'
  if (status === 0) return 'pending'
  return status < 0 ? 'failed' : 'pending'
}
