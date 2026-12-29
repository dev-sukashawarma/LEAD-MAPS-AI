import { NextResponse } from 'next/server'
import { z } from 'zod'
import { refuseShop } from '@/lib/auth/shop'
import { listEligibleLeads } from '@/lib/campaigns/repo'
import type { Db } from '@/lib/db/client'
import type { Lead } from '@/lib/db/schema'
import { addTestLead } from '@/lib/leads/test-lead'
import { startBatches } from '@/lib/outreach/batch'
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
const ABOUT_MAX = 200
/** The newest ones; the shop matches and shows them all at once. */
const LEADS_MAX = 1000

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

/** Businesses that can get an opener. `about` is what is publicly known of them, to judge which offer fits. */
const eligible = (db: Db) => listEligibleLeads(db).filter((l) => l.kind === 'business').slice(0, LEADS_MAX)
const leadView = (l: Lead) => ({ id: l.id, placeId: l.placeId, name: l.name, category: l.category, city: l.city, district: l.district, rating: l.rating, ratingCount: l.ratingCount })
const leadAbout = (l: Lead) => ({ ...leadView(l), hasWebsite: Boolean(l.website), about: (l.siteDescription ?? l.summary ?? l.about ?? '').slice(0, ABOUT_MAX) })

/**
 * What the shop needs to compose a batch. `?part=status` is only the queue, for polling, and `?part=leads` only the
 * businesses with what is known of them, for matching offers; neither asks SendWia anything.
 */
export async function GET(req: Request) {
  const refused = refuseShop(req)
  if (refused) return refused
  const db = workspaceDb(MAIN_WORKSPACE)
  const part = new URL(req.url).searchParams.get('part')
  if (part === 'status') return NextResponse.json({ status: status(db) })
  if (part === 'leads') return NextResponse.json({ leads: eligible(db).map(leadAbout) })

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
    leads: eligible(db).map(leadView),
    status: status(db),
  })
}

const offer = z.object({
  leadIds: z.array(z.number().int().positive()).max(BATCH_MAX, `Maksimal ${BATCH_MAX} lead sekali kirim`).default([]),
  variables: z
    .array(z.union([z.object({ field: z.enum(['name', 'city', 'category']) }).strict(), z.object({ text: z.string().trim().min(1, 'Isi semua bagian pesan').max(300) }).strict()]))
    .max(20),
  instructions: z.string().trim().min(20, 'Arahan untuk AI terlalu pendek').max(5000),
})
const start = z.object({
  templateId: z.number().int().positive(),
  /** One entry per product, each with its own leads. */
  offers: z.array(offer).min(1).max(30),
  /** The owner's own number instead of leads, to see the opener and try the answers. */
  testPhone: z.string().trim().max(30).optional(),
})

/** Queues openers; leads that already got one, or asked to stop, are skipped, so a repeated request sends nothing twice. */
export async function POST(req: Request) {
  const refused = refuseShop(req)
  if (refused) return refused
  // Before a send could hold several products, its one offer stood at the top level.
  const body = await req.json().catch(() => null)
  const parsed = start.safeParse(body && typeof body === 'object' && !('offers' in body) ? { ...body, offers: [body] } : body)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }, { status: 400 })
  const { testPhone, templateId, offers } = parsed.data
  const ids = offers.flatMap((o) => o.leadIds)
  if (testPhone ? ids.length > 0 || offers.length > 1 : offers.some((o) => o.leadIds.length === 0)) return NextResponse.json({ error: 'Pilih minimal satu lead' }, { status: 400 })
  if (ids.length > BATCH_MAX) return NextResponse.json({ error: `Maksimal ${BATCH_MAX} lead sekali kirim` }, { status: 400 })
  if (new Set(ids).size < ids.length) return NextResponse.json({ error: 'Satu lead hanya bisa ditawari satu produk' }, { status: 400 })
  const db = workspaceDb(MAIN_WORKSPACE)
  if (testPhone) {
    const test = addTestLead(db, { phone: testPhone, name: 'Usaha Tes' })
    if (!test.ok) return NextResponse.json({ error: test.error }, { status: 400 })
    offers[0].leadIds = [test.lead.id]
  }
  const result = await startBatches(db, { templateId, sender: null, parts: offers })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  const total = (key: 'queued' | 'skipped') => result.values.reduce((n, v) => n + v[key], 0)
  return NextResponse.json({ queued: total('queued'), skipped: total('skipped'), status: status(db) }, { status: 201 })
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
