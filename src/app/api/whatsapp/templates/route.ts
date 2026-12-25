import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { getSendwiaApi } from '@/lib/sendwia/config'
import { chosenSenders } from '@/lib/sendwia/senders'
import { templatesForSenders } from '@/lib/sendwia/templates'

/** Meta-approved templates the chosen number(s) can open a chat with. `from`: a number's id, "all", or empty. */
export async function GET(req: Request) {
  const from = new URL(req.url).searchParams.get('from')
  const db = await getDb()
  const api = getSendwiaApi(db)
  const senders = chosenSenders(db, from === 'all' ? 'all' : from ? Number(from) : null)
  if (!api || senders.length === 0) return NextResponse.json({ error: 'Belum ada nomor WhatsApp yang terhubung' }, { status: 400 })
  try {
    return NextResponse.json(await templatesForSenders(api, senders.map((s) => s.providerId)))
  } catch (err) {
    console.error('Loading SendWia templates failed:', err)
    return NextResponse.json({ error: 'Template tidak bisa dimuat dari SendWia. Coba lagi sebentar.' }, { status: 502 })
  }
}
