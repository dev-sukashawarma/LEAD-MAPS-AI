import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isAdmin } from '@/lib/auth/current-user'
import { CHATGERCEP_KEY, ChatgercepError, chatgercepUrl } from '@/lib/chatgercep/client'
import { chatgercepView, checkChatgercep, connectChatgercep, disconnectChatgercep } from '@/lib/chatgercep/connection'
import { getDb } from '@/lib/db/client'

// Internal feature: the other logins neither see nor use it.
const forbidden = () => NextResponse.json({ error: 'Fitur ini khusus admin' }, { status: 403 })

export async function GET() {
  if (!(await isAdmin())) return forbidden()
  return NextResponse.json(chatgercepView(await getDb()))
}

const schema = z.object({
  url: z.string().trim().max(200),
  key: z.string().trim().regex(CHATGERCEP_KEY, 'Kunci ChatGercep diawali cgk_. Salin lengkap dari halaman nomor di ChatGercep.'),
})

/** Checks and saves the ChatGercep key. A number that is not ready yet is saved too, with the reason as a warning. */
export async function PUT(req: Request) {
  if (!(await isAdmin())) return forbidden()
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Data tidak valid' }, { status: 400 })
  const url = chatgercepUrl(parsed.data.url)
  if (!url) return NextResponse.json({ error: 'Alamat ChatGercep harus diawali https://' }, { status: 400 })
  const db = await getDb()
  try {
    await connectChatgercep(db, url, parsed.data.key)
  } catch (err) {
    // A refused key is the user's input; anything else is ChatGercep being unreachable.
    const status = err instanceof ChatgercepError && err.code !== 'kunci_tidak_sah' ? 502 : 400
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Gagal menghubungi ChatGercep' }, { status })
  }
  return NextResponse.json(chatgercepView(db))
}

/** "Cek ulang": asks ChatGercep whether the number is ready now. */
export async function POST() {
  if (!(await isAdmin())) return forbidden()
  const db = await getDb()
  await checkChatgercep(db)
  return NextResponse.json(chatgercepView(db))
}

export async function DELETE() {
  if (!(await isAdmin())) return forbidden()
  const db = await getDb()
  disconnectChatgercep(db)
  return NextResponse.json(chatgercepView(db))
}
