import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { sendManualEmailReply } from '@/lib/email/repo'
import { getEmailSender } from '@/lib/services'

const replySchema = z.object({ body: z.string().trim().min(1, 'Email tidak boleh kosong').max(20_000) })

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const parsed = replySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Email tidak valid' }, { status: 400 })
  }
  const db = await getDb()
  const result = await sendManualEmailReply(db, getEmailSender(db), Number(id), parsed.data.body)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
  return NextResponse.json(result)
}
