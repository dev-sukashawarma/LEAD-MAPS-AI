import { NextResponse } from 'next/server'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { webhookSecret } from '@/lib/sendwia/connection'
import { parseSendwiaWebhook, verifySendwiaSignature } from '@/lib/sendwia/events'
import { accountLookup } from '@/lib/sendwia/sync'
import { listWorkspaces, workspaceDb } from '@/lib/workspaces'

const refused = () => NextResponse.json({ error: 'Invalid signature' }, { status: 401 })

/** Events from SendWia for one workspace. Anything but a 2xx makes SendWia deliver it again later. */
export async function POST(req: Request, { params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params
  // Checked first: opening an unknown workspace would create a database for it.
  if (!listWorkspaces().includes(workspace)) return refused()
  const db = workspaceDb(workspace)
  const secret = webhookSecret(db)
  const rawBody = await req.text()
  if (!secret || !verifySendwiaSignature(rawBody, req.headers.get('X-SendWia-Signature'), secret)) return refused()

  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const event = parseSendwiaWebhook(payload, accountLookup(db))
  if (event) await handleWaEvents(db, [event])
  return NextResponse.json({ success: true })
}
