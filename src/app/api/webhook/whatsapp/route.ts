import { NextResponse } from 'next/server'
import { MAIN_WORKSPACE, workspaceDb } from '@/lib/workspaces'
import { handleWaEvents } from '@/lib/inbound/handle-events'
import { parseWebhook, verifyChallenge, verifySignature } from '@/lib/whatsapp/webhook'

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams
  const verifyToken = process.env.WA_VERIFY_TOKEN ?? ''
  const challenge = verifyChallenge(params, verifyToken)
  if (!challenge) {
    return new NextResponse('Forbidden', { status: 403 })
  }
  return new NextResponse(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } })
}

export async function POST(req: Request) {
  const rawBody = await req.text().catch(() => '')
  const appSecret = process.env.WA_APP_SECRET
  const signature = req.headers.get('X-Hub-Signature-256')

  if (appSecret) {
    const valid = verifySignature(rawBody, signature, appSecret)
    if (!valid) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
    }
  }

  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const events = parseWebhook(payload)
  await handleWaEvents(workspaceDb(MAIN_WORKSPACE), events)

  return NextResponse.json({ success: true })
}