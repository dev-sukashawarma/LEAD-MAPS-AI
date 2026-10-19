import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { getSettings, settingsPatchSchema, updateSettings } from '@/lib/settings/repo'

export function GET() {
  return NextResponse.json(getSettings(getDb()))
}

export async function PATCH(req: Request) {
  const body = await req.json().catch(() => null)
  const parsed = settingsPatchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Data pengaturan tidak valid' }, { status: 400 })
  }
  const updated = updateSettings(getDb(), parsed.data)
  return NextResponse.json(updated)
}