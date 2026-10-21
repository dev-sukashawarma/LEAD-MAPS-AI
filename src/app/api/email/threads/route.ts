import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { listEmailThreads } from '@/lib/email/repo'

export function GET() {
  return NextResponse.json(listEmailThreads(getDb()))
}
