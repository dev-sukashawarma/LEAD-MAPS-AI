import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { getOutreachStatus } from '@/lib/outreach/queue'

export async function GET() {
  return NextResponse.json(getOutreachStatus(await getDb()))
}
