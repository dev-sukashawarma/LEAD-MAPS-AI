import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { accountView, listWaAccounts } from '@/lib/wa-accounts/repo'

/** Our WhatsApp numbers. They are added and removed at SendWia; see /api/whatsapp/connection. */
export async function GET() {
  return NextResponse.json(await Promise.all(listWaAccounts(await getDb()).map(accountView)))
}
