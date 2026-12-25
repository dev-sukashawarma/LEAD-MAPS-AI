import { NextResponse } from 'next/server'
import { z } from 'zod'
import { sendManualReply } from '@/lib/conversations/repo'
import { getDb } from '@/lib/db/client'
import { getWhatsAppClient } from '@/lib/services'

const replySchema = z
  .object({
    body: z.string().trim().default(''),
    mediaUrl: z.string().optional(),
  })
  .refine((data) => data.body.length > 0 || Boolean(data.mediaUrl), {
    message: 'Pesan atau foto tidak boleh kosong',
  })

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const json = await req.json().catch(() => null)
  const parsed = replySchema.safeParse(json)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Pesan tidak valid' }, { status: 400 })
  }
  const bodyText = parsed.data.body || (parsed.data.mediaUrl ? '[Foto]' : '')
  const db = await getDb()
  const result = await sendManualReply(
    db,
    getWhatsAppClient(db),
    Number(id),
    bodyText,
    new Date(),
    parsed.data.mediaUrl,
  )
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 })
  }
  return NextResponse.json(result)
}
