import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { listOutlets, outletSchema, saveOutlet } from '@/lib/outlets/repo'

/** The business's own outlets: points to search leads around. */
export async function GET() {
  return NextResponse.json(listOutlets(await getDb()))
}

export async function POST(req: Request) {
  const parsed = outletSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Data outlet tidak valid' }, { status: 400 })
  return NextResponse.json(saveOutlet(await getDb(), parsed.data), { status: 201 })
}
