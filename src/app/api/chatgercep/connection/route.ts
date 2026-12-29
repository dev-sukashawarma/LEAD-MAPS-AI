import { NextResponse } from 'next/server'
import { isAdmin, requestWorkspace } from '@/lib/auth/current-user'
import { chatgercepView, checkChatgercep } from '@/lib/chatgercep/connection'
import { getDb } from '@/lib/db/client'
import { serverKeys } from '@/lib/sendwia/server-keys'
import { getSettings } from '@/lib/settings/repo'

/** This login's database when ChatGercep is in use for it; null hides it. Internal: logins without a key on the server never see it. */
async function allowedDb() {
  if (!(await isAdmin())) {
    const workspace = await requestWorkspace()
    return workspace && serverKeys(workspace).chatgercep ? getDb() : null
  }
  const db = await getDb()
  return serverKeys().chatgercep || getSettings(db).chatgercep ? db : null
}

const forbidden = () => NextResponse.json({ error: 'Fitur ini tidak aktif' }, { status: 403 })

/** The key itself is set on the server (CHATGERCEP_KEY, BUSINESS_KEYS), never from the app. */
export async function GET() {
  const db = await allowedDb()
  return db ? NextResponse.json(chatgercepView(db)) : forbidden()
}

/** "Cek ulang": asks ChatGercep whether the number is ready now. */
export async function POST() {
  const db = await allowedDb()
  if (!db) return forbidden()
  await checkChatgercep(db)
  return NextResponse.json(chatgercepView(db))
}
