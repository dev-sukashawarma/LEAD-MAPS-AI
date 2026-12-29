import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

const MIN_KEY = 24
const hash = (text: string) => createHash('sha256').update(text).digest()

/**
 * The shop's own dashboard, server to server: `Authorization: Bearer <WA_HISTORY_KEY>`. Null when it may go on;
 * otherwise the answer to give. Without that key on this server its routes do not exist.
 */
export function refuseShop(req: Request): NextResponse | null {
  const key = process.env.WA_HISTORY_KEY?.trim() ?? ''
  if (key.length < MIN_KEY) return NextResponse.json({ error: 'Tidak ditemukan' }, { status: 404 })
  const given = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? ''
  if (!timingSafeEqual(hash(given), hash(key))) return NextResponse.json({ error: 'Kunci ditolak' }, { status: 401 })
  return null
}
