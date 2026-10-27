import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { updateSettings } from '@/lib/settings/repo'

export async function POST() {
  updateSettings((await getDb()), { globalPause: false, pauseReason: null })
  return NextResponse.json({ ok: true })
}