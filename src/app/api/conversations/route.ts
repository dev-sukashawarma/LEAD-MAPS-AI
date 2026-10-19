import { NextResponse } from 'next/server'
import { listConversations } from '@/lib/conversations/repo'
import { getDb } from '@/lib/db/client'

export function GET() {
  return NextResponse.json(listConversations(getDb()))
}