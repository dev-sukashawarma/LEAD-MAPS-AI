import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { getSettings, settingsConflict, settingsPatchSchema, updateSettings } from '@/lib/settings/repo'

export function GET() {
  return NextResponse.json(getSettings(getDb()))
}

export async function PATCH(req: Request) {
  const body = await req.json().catch(() => null)
  const parsed = settingsPatchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Data pengaturan tidak valid' }, { status: 400 })
  }
  const db = getDb()
  const conflict = settingsConflict({ ...getSettings(db), ...parsed.data })
  if (conflict) return NextResponse.json({ error: conflict }, { status: 400 })
  const updated = updateSettings(db, parsed.data)
  return NextResponse.json(updated)
}