import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { addTestLead } from '@/lib/leads/test-lead'

const schema = z.object({
  name: z.string().trim().max(100).nullish(),
  phone: z.string().trim().max(40).nullish(),
  email: z.string().trim().max(200).nullish(),
})

/** Adds (or resets) a lead with the owner's own number/email to try the AI on. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Data tidak valid' }, { status: 400 })
  const result = addTestLead((await getDb()), parsed.data)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
  return NextResponse.json({ id: result.lead.id, name: result.lead.name }, { status: 201 })
}
