import { NextResponse } from 'next/server'
import QRCode from 'qrcode'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { getSettings, updateSettings } from '@/lib/settings/repo'

async function snapshot() {
  const s = getSettings(getDb())
  return {
    status: s.waLinkStatus,
    phone: s.waLinkPhone,
    error: s.waLinkError,
    pendingCommand: s.waLinkCommand,
    qr: s.waLinkStatus === 'qr' && s.waLinkQr ? await QRCode.toDataURL(s.waLinkQr, { margin: 1, width: 280 }) : null,
  }
}

export async function GET() {
  return NextResponse.json(await snapshot())
}

const schema = z.object({ action: z.enum(['connect', 'logout']) })

/** The worker owns the WhatsApp socket; the web app only leaves it a command. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Aksi tidak valid' }, { status: 400 })
  updateSettings(getDb(), {
    waLinkCommand: parsed.data.action,
    ...(parsed.data.action === 'connect' ? { waLinkStatus: 'connecting' as const, waLinkError: null } : {}),
  })
  return NextResponse.json(await snapshot())
}
