import { NextResponse } from 'next/server'
import { z } from 'zod'
import { refuseShop } from '@/lib/auth/shop'
import { listEligibleLeads } from '@/lib/campaigns/repo'
import type { Db } from '@/lib/db/client'
import { addTestLead } from '@/lib/leads/test-lead'
import { startBatch } from '@/lib/outreach/batch'
import { getOutreachStatus } from '@/lib/outreach/queue'
import { getSendwiaApi, isTestMode } from '@/lib/sendwia/config'
import { chosenSenders } from '@/lib/sendwia/senders'
import { templatesForSenders } from '@/lib/sendwia/templates'
import { applySettings } from '@/lib/settings/apply'
import { settingsPatchSchema, type Settings } from '@/lib/settings/repo'
import { MAIN_WORKSPACE, workspaceDb } from '@/lib/workspaces'

export const dynamic = 'force-dynamic'

/** Openers cost money and put the number at risk, so the shop sends them in small batches. */
const BATCH_MAX = 50
const RECENT = 10

const seconds = (d: Date | null) => (d ? Math.floor(d.getTime() / 1000) : null)

function status(db: Db) {
  const s = getOutreachStatus(db)
  const item = (q: (typeof s.recent)[number]) => ({ id: q.id, name: q.leadName, status: q.status, sentAt: seconds(q.sentAt), error: q.lastError })
  return {
    pending: s.pending,
    sentLast24h: s.sentLast24h,
    paused: s.paused,
    pauseReason: s.pauseReason,
    nextSendAt: seconds(s.nextSendAt),
    cappedUntil: seconds(s.cappedUntil),
    dailyCap: s.unlimited ? null : s.dailyCap,
    hours: s.sendAnytime ? null : { start: s.startHour, end: s.endHour },
    recent: s.recent.slice(0, RECENT).map(item),
  }
}

/** What the shop needs to compose a batch; `?part=status` is only the queue, for polling, and asks SendWia nothing. */
export async function GET(req: Request) {
  const refused = refuseShop(req)
  if (refused) return refused
  const db = workspaceDb(MAIN_WORKSPACE)
  if (new URL(req.url).searchParams.get('part') === 'status') return NextResponse.json({ status: status(db) })

  const api = getSendwiaApi(db)
  const senders = chosenSenders(db, null)
  let problem = !api || senders.length === 0 ? 'Nomor WhatsApp belum terhubung di Leads Maps AI.' : null
  if (!problem && isTestMode(db)) problem = 'API key SendWia di Leads Maps AI masih Mode Uji: pesan tidak benar-benar terkirim.'
  const [templates, me] = await Promise.all([
    api && senders.length > 0
      ? templatesForSenders(api, senders.map((s) => s.providerId)).catch((err) => {
          console.error('Reading the SendWia templates for the shop failed:', err)
          problem ??= 'SendWia sedang tidak bisa dihubungi. Coba lagi sebentar.'
          return []
        })
      : [],
    api ? api.me().catch(() => null) : null,
  ])
  return NextResponse.json({
    problem,
    balance: me?.balance?.currency === 'IDR' ? me.balance.amount : null,
    templates: templates.filter((t) => !t.unsupported && t.name.startsWith('lead_')).map(({ id, name, body, keys, footer }) => ({ id, name, body, keys, footer })),
    leads: listEligibleLeads(db).filter((l) => l.kind === 'business').map((l) => ({ id: l.id, placeId: l.placeId, name: l.name, category: l.category, city: l.city, district: l.district, rating: l.rating, ratingCount: l.ratingCount })),
    status: status(db),
  })
}

const start = z.object({
  leadIds: z.array(z.number().int().positive()).max(BATCH_MAX, `Maksimal ${BATCH_MAX} lead sekali kirim`).default([]),
  /** The owner's own number instead of leads, to see the opener and try the answers. */
  testPhone: z.string().trim().max(30).optional(),
  templateId: z.number().int().positive(),
  variables: z
    .array(z.union([z.object({ field: z.enum(['name', 'city', 'category']) }).strict(), z.object({ text: z.string().trim().min(1, 'Isi semua bagian pesan').max(300) }).strict()]))
    .max(20),
  instructions: z.string().trim().min(20, 'Arahan untuk AI terlalu pendek').max(5000),
})

/** Queues openers; leads that already got one, or asked to stop, are skipped, so a repeated request sends nothing twice. */
export async function POST(req: Request) {
  const refused = refuseShop(req)
  if (refused) return refused
  const parsed = start.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }, { status: 400 })
  const { testPhone, ...batch } = parsed.data
  if (testPhone ? batch.leadIds.length > 0 : batch.leadIds.length === 0) return NextResponse.json({ error: 'Pilih minimal satu lead' }, { status: 400 })
  const db = workspaceDb(MAIN_WORKSPACE)
  if (testPhone) {
    const test = addTestLead(db, { phone: testPhone, name: 'Usaha Tes' })
    if (!test.ok) return NextResponse.json({ error: test.error }, { status: 400 })
    batch.leadIds = [test.lead.id]
  }
  const result = await startBatch(db, { ...batch, sender: null })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ queued: result.value.queued, skipped: result.value.skipped, status: status(db) }, { status: 201 })
}

const change = settingsPatchSchema
  .pick({ dailyCap: true, startHour: true, endHour: true })
  .extend({ paused: z.boolean().optional() })
  .strict()

/** Pauses or resumes sending, or sets the daily cap and the sending hours. */
export async function PATCH(req: Request) {
  const refused = refuseShop(req)
  if (refused) return refused
  const parsed = change.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Pengaturan tidak valid' }, { status: 400 })
  const { paused, dailyCap, startHour, endHour } = parsed.data
  const patch: Partial<Settings> = {}
  if (paused !== undefined) Object.assign(patch, { globalPause: paused, pauseReason: paused ? 'Dijeda dari dashboard toko' : null })
  if (dailyCap !== undefined) Object.assign(patch, { dailyCap, unlimitedDaily: false })
  if (startHour !== undefined && endHour !== undefined) Object.assign(patch, { startHour, endHour, sendAnytime: false })
  const db = workspaceDb(MAIN_WORKSPACE)
  const result = applySettings(db, patch)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
  return NextResponse.json({ status: status(db) })
}
