# LeadMap-AI — Plan 2: Outreach Bot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mengirim pesan template WhatsApp pertama secara otomatis ke lead tersimpan (batas harian, jeda acak, jam kerja lokal), menerima balasan lewat webhook, lalu membalas otomatis memakai AI melalui 9Router, dengan opt-out permanen dan ambil-alih manual.

**Architecture:** Melanjutkan Plan 1. Tabel baru (campaigns, outbox, conversations, messages, opt_outs, jobs, settings) di SQLite yang sama. Worker memproses tiga hal per putaran: job balasan AI → satu pesan outbox → job pencarian. Webhook Next.js hanya memverifikasi, menyimpan pesan, dan membuat job `ai_reply`; semua panggilan jaringan (WhatsApp, 9Router) dilakukan worker. Modul `src/lib/` menerima client lewat parameter sehingga bisa dites dengan fake.

**Tech Stack:** Sama dengan Plan 1, ditambah paket npm `openai` (client untuk endpoint OpenAI-compatible 9Router) dan WhatsApp Cloud API (Graph API via `fetch`).

**Spec:** `docs/superpowers/specs/2026-10-19-leadmap-ai-design.md` (bagian 6–10). **Prasyarat:** Plan 1 (`2026-10-19-leadmap-ai-1-lead-finder.md`) selesai.

## Global Constraints

- Pengiriman WhatsApp hanya lewat **WhatsApp Cloud API resmi**: `POST https://graph.facebook.com/{WA_GRAPH_VERSION}/{WA_PHONE_NUMBER_ID}/messages`, header `Authorization: Bearer {WA_ACCESS_TOKEN}`. `WA_GRAPH_VERSION` default `v23.0`.
- Pesan pertama ke lead **hanya template** yang sudah disetujui Meta. Teks bebas (balasan AI/manual) hanya dalam **24 jam** sejak pesan masuk terakhir dari lead.
- Satu lead hanya bisa dikirimi template pertama **satu kali seumur hidup** (unique `outbox.lead_id`).
- Default aturan kirim (bisa diubah di `/settings`): `dailyCap` 50, jeda acak `minDelaySec` 30 – `maxDelaySec` 90, jam kirim `startHour` 9 – `endHour` 17 (eksklusif) di zona waktu lead. Batas harian dihitung sebagai **jendela 24 jam bergulir**.
- Retry kirim: maksimal 3 percobaan, backoff 1 menit → 5 menit → 30 menit.
- Kode error WA: `131026` → lead `invalid`; `131047` → di luar jendela 24 jam; `131048`, `131056`, `190`, `368`, `131031` → **jeda global** semua pengiriman; HTTP 5xx, `130429`, `131000`, `2`, dan error jaringan → retry.
- Opt-out (kata kunci atau keputusan AI) → masuk `opt_outs`, lead `status = opted_out`, satu konfirmasi singkat dikirim, lalu tidak pernah dikirimi lagi.
- AI: maksimal 10 balasan per percakapan; AI gagal/invalid → percakapan `needs_human`, tidak ada pesan yang dikirim.
- AI lewat **9Router**: `POST {AI_BASE_URL}/chat/completions` (default `http://localhost:20128/v1`) memakai paket `openai`, model `AI_MODEL` (format 9Router `provider/model`, mis. `cc/claude-opus-4-6`, atau nama combo), header `X-9Router-Token-Saver: off`. JSON diminta lewat prompt (9Router tidak mendokumentasikan JSON mode); objek JSON pertama di respons diekstrak dan divalidasi zod.
- Webhook memverifikasi `X-Hub-Signature-256` (HMAC-SHA256 dengan `WA_APP_SECRET`) dan idempoten berdasarkan `wa_message_id`.
- Teks UI dalam Bahasa Indonesia. Pesan ke lead (konfirmasi opt-out) dalam bahasa Inggris; balasan AI mengikuti bahasa lead.
- Commit message diakhiri baris `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## File Structure

```
src/
  lib/
    db/schema.ts                  # (modify) + 7 tabel baru
    settings/repo.ts              # getSettings, updateSettings, DEFAULT_SETTINGS, settingsPatchSchema
    whatsapp/client.ts            # sendTemplate, sendText, WaApiError
    whatsapp/errors.ts            # classifyWaError, RETRY_BACKOFF_MS
    whatsapp/webhook.ts           # verifySignature, verifyChallenge, parseWebhook
    queue/schedule.ts             # localHour, isWithinWorkingHours, nextWorkingStart, pickDelayMs
    campaigns/repo.ts             # createCampaign, buildTemplateParams, listCampaigns, ...
    conversations/repo.ts         # getOrCreateConversation, addMessage, sendManualReply, ...
    queue/outbox.ts               # processOutbox
    ai/optout.ts                  # isOptOut, OPT_OUT_CONFIRMATION
    ai/responder.ts               # AiResponder, createRouterResponder, parseDecision
    inbound/handle-events.ts      # handleWaEvents
    inbound/ai-jobs.ts            # processAiJobs
    services.ts                   # client WA & AI dari env
  worker/tick.ts                  # (modify) + AI jobs & outbox
  app/
    layout.tsx                    # (modify) nav + banner jeda
    pause-banner.tsx              # banner client
    campaigns/page.tsx
    inbox/page.tsx
    settings/page.tsx
    api/webhook/whatsapp/route.ts
    api/campaigns/route.ts
    api/campaigns/[id]/status/route.ts
    api/conversations/route.ts
    api/conversations/[id]/route.ts
    api/conversations/[id]/mode/route.ts
    api/conversations/[id]/reply/route.ts
    api/settings/route.ts
    api/settings/resume/route.ts
scripts/
  worker.ts                       # (modify) wiring outreach
  add-test-lead.ts                # tambah lead uji coba manual
tests/
  helpers/leads.ts
  helpers/fakes.ts
  settings/repo.test.ts
  whatsapp/client.test.ts
  whatsapp/errors.test.ts
  whatsapp/webhook.test.ts
  queue/schedule.test.ts
  campaigns/repo.test.ts
  conversations/repo.test.ts
  queue/outbox.test.ts
  ai/optout.test.ts
  ai/responder.test.ts
  inbound/handle-events.test.ts
  inbound/ai-jobs.test.ts
  worker/tick.test.ts             # (modify)
  api/webhook-route.test.ts
  integration/outreach-flow.test.ts
```

---

### Task 1: Skema outreach & pengaturan

**Files:**
- Modify: `src/lib/db/schema.ts` (tambah di akhir file)
- Create: `src/lib/settings/repo.ts`, `tests/settings/repo.test.ts`, `tests/helpers/leads.ts`, `drizzle/0001_outreach.sql` (generated)

**Interfaces:**
- Consumes: `leads`, `Db`, `testDb` dari Plan 1.
- Produces:
  - Tabel `campaigns`, `outbox`, `conversations`, `messages`, `optOuts`, `jobs`, `settings`; tipe `Campaign`, `OutboxItem`, `Conversation`, `Message`, `Job`, `VariableSource`, `AiReplyPayload`.
  - `type Settings = { productInfo: string; dailyCap: number; minDelaySec: number; maxDelaySec: number; startHour: number; endHour: number; globalPause: boolean; pauseReason: string | null; nextAllowedAt: number | null }`
  - `DEFAULT_SETTINGS: Settings`, `getSettings(db: Db): Settings`, `updateSettings(db: Db, patch: Partial<Settings>): Settings`
  - `settingsPatchSchema` (zod) untuk field yang boleh diubah user: `productInfo`, `dailyCap`, `minDelaySec`, `maxDelaySec`, `startHour`, `endHour`.
  - Helper test `insertLead(db: Db, overrides?: Partial<typeof leads.$inferInsert>): Lead` — nomor unik `+9715xxxxxxxx`, `waStatus: 'new'`, `timezone: null`.

- [ ] **Step 1: Tambah tabel di akhir `src/lib/db/schema.ts`**

```ts
export type VariableSource = { field: 'name' | 'city' | 'category' } | { text: string }

export const campaigns = sqliteTable('campaigns', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  templateName: text('template_name').notNull(),
  templateLang: text('template_lang').notNull(),
  variableMap: text('variable_map', { mode: 'json' }).$type<VariableSource[]>().notNull(),
  status: text('status', { enum: ['running', 'paused', 'done'] }).notNull().default('running'),
  createdAt: createdAt(),
})

export const outbox = sqliteTable(
  'outbox',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    campaignId: integer('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    leadId: integer('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['pending', 'sending', 'sent', 'failed'] })
      .notNull()
      .default('pending'),
    attempts: integer('attempts').notNull().default(0),
    sendAfter: integer('send_after', { mode: 'timestamp_ms' }).notNull(),
    waMessageId: text('wa_message_id'),
    lastError: text('last_error'),
    sentAt: integer('sent_at', { mode: 'timestamp_ms' }),
  },
  (t) => [uniqueIndex('outbox_lead').on(t.leadId)],
)

export const conversations = sqliteTable('conversations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  leadId: integer('lead_id')
    .notNull()
    .unique()
    .references(() => leads.id, { onDelete: 'cascade' }),
  mode: text('mode', { enum: ['ai', 'human'] }).notNull().default('ai'),
  needsHuman: integer('needs_human', { mode: 'boolean' }).notNull().default(false),
  aiReplyCount: integer('ai_reply_count').notNull().default(0),
  lastInboundAt: integer('last_inbound_at', { mode: 'timestamp_ms' }),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
})

export const messages = sqliteTable('messages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  conversationId: integer('conversation_id')
    .notNull()
    .references(() => conversations.id, { onDelete: 'cascade' }),
  direction: text('direction', { enum: ['in', 'out'] }).notNull(),
  author: text('author', { enum: ['lead', 'ai', 'human', 'template'] }).notNull(),
  body: text('body').notNull(),
  waMessageId: text('wa_message_id').unique(),
  status: text('status'),
  createdAt: createdAt(),
})

export const optOuts = sqliteTable('opt_outs', {
  phoneE164: text('phone_e164').primaryKey(),
  reason: text('reason').notNull(),
  createdAt: createdAt(),
})

export type AiReplyPayload = { conversationId: number; messageId: number }

export const jobs = sqliteTable('jobs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  type: text('type', { enum: ['ai_reply'] }).notNull(),
  payload: text('payload', { mode: 'json' }).$type<AiReplyPayload>().notNull(),
  status: text('status', { enum: ['pending', 'done'] }).notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  createdAt: createdAt(),
})

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>(),
})

export type Campaign = typeof campaigns.$inferSelect
export type OutboxItem = typeof outbox.$inferSelect
export type Conversation = typeof conversations.$inferSelect
export type Message = typeof messages.$inferSelect
export type Job = typeof jobs.$inferSelect
```

- [ ] **Step 2: Generate migrasi**

Run: `npx drizzle-kit generate --name outreach`
Expected: `drizzle/0001_outreach.sql` terbentuk berisi `CREATE TABLE` untuk 7 tabel baru (tanpa mengubah tabel lama).

- [ ] **Step 3: Tulis helper lead & failing test pengaturan**

`tests/helpers/leads.ts`:
```ts
import type { Db } from '@/lib/db/client'
import { leads, type Lead } from '@/lib/db/schema'

let counter = 0

export function insertLead(db: Db, overrides: Partial<typeof leads.$inferInsert> = {}): Lead {
  counter++
  return db
    .insert(leads)
    .values({
      placeId: `place-${counter}`,
      name: `Lead ${counter}`,
      country: 'AE',
      city: 'Dubai',
      category: 'Pemasok batu bara',
      phoneE164: `+9715${String(counter).padStart(8, '0')}`,
      phoneType: 'mobile',
      waStatus: 'new',
      ...overrides,
    })
    .returning()
    .get()
}
```

`tests/settings/repo.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  getSettings,
  settingsPatchSchema,
  updateSettings,
} from '@/lib/settings/repo'
import { testDb } from '../helpers/db'

describe('settings', () => {
  it('returns defaults on an empty database', () => {
    expect(getSettings(testDb())).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS).toMatchObject({
      dailyCap: 50,
      minDelaySec: 30,
      maxDelaySec: 90,
      startHour: 9,
      endHour: 17,
      globalPause: false,
    })
  })

  it('persists updates, including null, and ignores unknown keys', () => {
    const db = testDb()
    updateSettings(db, { dailyCap: 10, globalPause: true, pauseReason: 'spam limit' })
    updateSettings(db, { bogus: 1 } as never)
    let s = getSettings(db)
    expect(s.dailyCap).toBe(10)
    expect(s.globalPause).toBe(true)
    expect(s.pauseReason).toBe('spam limit')
    expect('bogus' in s).toBe(false)
    s = updateSettings(db, { pauseReason: null, globalPause: false })
    expect(s.pauseReason).toBeNull()
    expect(s.globalPause).toBe(false)
  })

  it('validates user-editable fields', () => {
    expect(settingsPatchSchema.safeParse({ dailyCap: 20, productInfo: 'We sell charcoal' }).success).toBe(true)
    expect(settingsPatchSchema.safeParse({ dailyCap: 0 }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ startHour: 25 }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ globalPause: true }).success).toBe(false)
  })
})
```

- [ ] **Step 4: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/settings`
Expected: FAIL — module `@/lib/settings/repo` tidak ditemukan.

- [ ] **Step 5: Implementasi `src/lib/settings/repo.ts`**

```ts
import { z } from 'zod'
import type { Db } from '@/lib/db/client'
import { settings } from '@/lib/db/schema'

export type Settings = {
  productInfo: string
  dailyCap: number
  minDelaySec: number
  maxDelaySec: number
  startHour: number
  endHour: number
  globalPause: boolean
  pauseReason: string | null
  nextAllowedAt: number | null
}

export const DEFAULT_SETTINGS: Settings = {
  productInfo: '',
  dailyCap: 50,
  minDelaySec: 30,
  maxDelaySec: 90,
  startHour: 9,
  endHour: 17,
  globalPause: false,
  pauseReason: null,
  nextAllowedAt: null,
}

export const settingsPatchSchema = z
  .object({
    productInfo: z.string().max(10_000),
    dailyCap: z.number().int().min(1).max(1000),
    minDelaySec: z.number().int().min(5).max(3600),
    maxDelaySec: z.number().int().min(5).max(3600),
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(1).max(24),
  })
  .partial()
  .strict()

export function getSettings(db: Db): Settings {
  const stored: Record<string, unknown> = {}
  for (const row of db.select().from(settings).all()) {
    if (row.key in DEFAULT_SETTINGS) stored[row.key] = row.value
  }
  return { ...DEFAULT_SETTINGS, ...stored } as Settings
}

export function updateSettings(db: Db, patch: Partial<Settings>): Settings {
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in DEFAULT_SETTINGS) || value === undefined) continue
    db.insert(settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } })
      .run()
  }
  return getSettings(db)
}
```

- [ ] **Step 6: Jalankan seluruh test**

Run: `npm test`
Expected: PASS — test Plan 1 tetap lulus dan 3 test settings baru lulus.

- [ ] **Step 7: Commit**

```bash
git add src/lib/db/schema.ts drizzle src/lib/settings tests/settings tests/helpers/leads.ts
git commit -m "feat: add outreach tables and settings store

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: WhatsApp client & klasifikasi error

**Files:**
- Create: `src/lib/whatsapp/client.ts`, `src/lib/whatsapp/errors.ts`, `tests/whatsapp/client.test.ts`, `tests/whatsapp/errors.test.ts`

**Interfaces:**
- Produces (`client.ts`):
  - `class WaApiError extends Error { status: number; code: number | undefined }`
  - `interface WhatsAppClient { sendTemplate(to: string, template: { name: string; lang: string; params: string[] }): Promise<{ messageId: string }>; sendText(to: string, body: string): Promise<{ messageId: string }> }` — `to` dalam format E.164 (`+...`).
  - `createWhatsAppClient(opts: { phoneNumberId: string; accessToken: string; graphVersion?: string; fetch?: typeof fetch }): WhatsAppClient`
- Produces (`errors.ts`):
  - `type WaErrorAction = 'retry' | 'invalid_recipient' | 'pause_all' | 'outside_window' | 'fail'`
  - `classifyWaError(err: unknown): WaErrorAction`
  - `RETRY_BACKOFF_MS = [60_000, 300_000, 1_800_000]`, `MAX_SEND_ATTEMPTS = 3`

- [ ] **Step 1: Tulis failing test client**

`tests/whatsapp/client.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { createWhatsAppClient, WaApiError } from '@/lib/whatsapp/client'

function fakeFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(JSON.stringify(body), { status })
  }) as unknown as typeof fetch
  return { fn, calls }
}

const ok = { messages: [{ id: 'wamid.1' }] }

describe('createWhatsAppClient', () => {
  it('sends a template with body parameters', async () => {
    const f = fakeFetch(200, ok)
    const wa = createWhatsAppClient({ phoneNumberId: 'PNID', accessToken: 'TOKEN', fetch: f.fn })
    const res = await wa.sendTemplate('+971501234567', { name: 'intro', lang: 'en_US', params: ['Acme', 'Dubai'] })
    expect(res).toEqual({ messageId: 'wamid.1' })
    expect(f.calls[0].url).toBe('https://graph.facebook.com/v23.0/PNID/messages')
    expect((f.calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer TOKEN')
    expect(JSON.parse(f.calls[0].init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '971501234567',
      type: 'template',
      template: {
        name: 'intro',
        language: { code: 'en_US' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Acme' },
              { type: 'text', text: 'Dubai' },
            ],
          },
        ],
      },
    })
  })

  it('omits components for templates without parameters and honors graphVersion', async () => {
    const f = fakeFetch(200, ok)
    const wa = createWhatsAppClient({ phoneNumberId: 'PNID', accessToken: 'T', graphVersion: 'v99.0', fetch: f.fn })
    await wa.sendTemplate('+15551230000', { name: 'hello_world', lang: 'en_US', params: [] })
    expect(f.calls[0].url).toBe('https://graph.facebook.com/v99.0/PNID/messages')
    expect(JSON.parse(f.calls[0].init.body as string).template.components).toEqual([])
  })

  it('sends free text', async () => {
    const f = fakeFetch(200, ok)
    const wa = createWhatsAppClient({ phoneNumberId: 'PNID', accessToken: 'T', fetch: f.fn })
    await wa.sendText('+971501234567', 'Hello!')
    expect(JSON.parse(f.calls[0].init.body as string)).toMatchObject({
      to: '971501234567',
      type: 'text',
      text: { body: 'Hello!', preview_url: false },
    })
  })

  it('throws WaApiError with the Graph error code', async () => {
    const f = fakeFetch(400, { error: { code: 131026, message: 'Message undeliverable' } })
    const wa = createWhatsAppClient({ phoneNumberId: 'PNID', accessToken: 'T', fetch: f.fn })
    const err = await wa.sendText('+971501234567', 'x').catch((e) => e)
    expect(err).toBeInstanceOf(WaApiError)
    expect(err).toMatchObject({ status: 400, code: 131026 })
    expect(err.message).toContain('Message undeliverable')
  })
})
```

- [ ] **Step 2: Tulis failing test errors**

`tests/whatsapp/errors.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { WaApiError } from '@/lib/whatsapp/client'
import { classifyWaError } from '@/lib/whatsapp/errors'

const wa = (status: number, code?: number) => new WaApiError(status, code, 'x')

describe('classifyWaError', () => {
  it.each([
    [wa(400, 131026), 'invalid_recipient'],
    [wa(400, 131047), 'outside_window'],
    [wa(400, 131048), 'pause_all'],
    [wa(400, 131056), 'pause_all'],
    [wa(401, 190), 'pause_all'],
    [wa(403, 368), 'pause_all'],
    [wa(403, 131031), 'pause_all'],
    [wa(429, 130429), 'retry'],
    [wa(500, 131000), 'retry'],
    [wa(503), 'retry'],
    [wa(400, 132001), 'fail'],
    [new TypeError('fetch failed'), 'retry'],
  ])('%s -> %s', (err, action) => {
    expect(classifyWaError(err)).toBe(action)
  })
})
```

- [ ] **Step 3: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/whatsapp`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 4: Implementasi `src/lib/whatsapp/client.ts`**

```ts
export class WaApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | undefined,
    message: string,
  ) {
    super(`WhatsApp API ${status}${code ? ` (${code})` : ''}: ${message}`)
    this.name = 'WaApiError'
  }
}

export interface WhatsAppClient {
  sendTemplate(
    to: string,
    template: { name: string; lang: string; params: string[] },
  ): Promise<{ messageId: string }>
  sendText(to: string, body: string): Promise<{ messageId: string }>
}

type Options = {
  phoneNumberId: string
  accessToken: string
  graphVersion?: string
  fetch?: typeof fetch
}

type GraphResponse = {
  messages?: { id: string }[]
  error?: { code?: number; message?: string }
}

const digits = (e164: string) => e164.replace(/\D/g, '')

export function createWhatsAppClient({
  phoneNumberId,
  accessToken,
  graphVersion = 'v23.0',
  fetch: fetchImpl = globalThis.fetch,
}: Options): WhatsAppClient {
  const url = `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`

  async function send(payload: Record<string, unknown>): Promise<{ messageId: string }> {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...payload }),
    })
    const data = (await res.json().catch(() => ({}))) as GraphResponse
    if (!res.ok) {
      throw new WaApiError(res.status, data.error?.code, data.error?.message ?? res.statusText)
    }
    const messageId = data.messages?.[0]?.id
    if (!messageId) throw new WaApiError(res.status, undefined, 'Response has no message id')
    return { messageId }
  }

  return {
    sendTemplate: (to, t) =>
      send({
        to: digits(to),
        type: 'template',
        template: {
          name: t.name,
          language: { code: t.lang },
          components:
            t.params.length > 0
              ? [{ type: 'body', parameters: t.params.map((text) => ({ type: 'text', text })) }]
              : [],
        },
      }),
    sendText: (to, body) =>
      send({ to: digits(to), type: 'text', text: { body, preview_url: false } }),
  }
}
```

- [ ] **Step 5: Implementasi `src/lib/whatsapp/errors.ts`**

```ts
import { WaApiError } from './client'

export type WaErrorAction = 'retry' | 'invalid_recipient' | 'pause_all' | 'outside_window' | 'fail'

export const RETRY_BACKOFF_MS = [60_000, 300_000, 1_800_000]
export const MAX_SEND_ATTEMPTS = 3

const PAUSE_CODES = new Set([131048, 131056, 190, 368, 131031])
const RETRY_CODES = new Set([130429, 131000, 2])

export function classifyWaError(err: unknown): WaErrorAction {
  if (!(err instanceof WaApiError)) return 'retry'
  if (err.code === 131026) return 'invalid_recipient'
  if (err.code === 131047) return 'outside_window'
  if (err.code !== undefined && PAUSE_CODES.has(err.code)) return 'pause_all'
  if (err.status >= 500 || (err.code !== undefined && RETRY_CODES.has(err.code))) return 'retry'
  return 'fail'
}
```

- [ ] **Step 6: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/whatsapp`
Expected: PASS (16 tests).

- [ ] **Step 7: Commit**

```bash
git add src/lib/whatsapp tests/whatsapp
git commit -m "feat: add WhatsApp Cloud API client and error classification

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Verifikasi & parsing webhook

**Files:**
- Create: `src/lib/whatsapp/webhook.ts`, `tests/whatsapp/webhook.test.ts`

**Interfaces:**
- Produces:
  - `verifySignature(rawBody: string, header: string | null, appSecret: string): boolean`
  - `verifyChallenge(params: URLSearchParams, verifyToken: string): string | null`
  - `type WaEvent = { kind: 'message'; from: string; waMessageId: string; body: string; timestamp: number } | { kind: 'status'; waMessageId: string; status: 'sent' | 'delivered' | 'read' | 'failed'; errorCode?: number }` — `from` berupa digit tanpa `+`, `timestamp` dalam milidetik.
  - `parseWebhook(payload: unknown): WaEvent[]`

- [ ] **Step 1: Tulis failing test**

`tests/whatsapp/webhook.test.ts`:
```ts
import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { parseWebhook, verifyChallenge, verifySignature } from '@/lib/whatsapp/webhook'

const sign = (body: string, secret: string) =>
  'sha256=' + createHmac('sha256', secret).update(body).digest('hex')

describe('verifySignature', () => {
  const body = '{"object":"whatsapp_business_account"}'
  it('accepts a valid signature', () => {
    expect(verifySignature(body, sign(body, 'secret'), 'secret')).toBe(true)
  })
  it('rejects wrong, malformed or missing signatures', () => {
    expect(verifySignature(body, sign(body, 'other'), 'secret')).toBe(false)
    expect(verifySignature(body, 'sha256=zz', 'secret')).toBe(false)
    expect(verifySignature(body, null, 'secret')).toBe(false)
  })
})

describe('verifyChallenge', () => {
  it('returns the challenge only for a matching token', () => {
    const ok = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vt', 'hub.challenge': '123' })
    expect(verifyChallenge(ok, 'vt')).toBe('123')
    expect(verifyChallenge(ok, 'other')).toBeNull()
    expect(verifyChallenge(new URLSearchParams({ 'hub.verify_token': 'vt' }), 'vt')).toBeNull()
  })
})

describe('parseWebhook', () => {
  it('extracts messages and statuses', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                messages: [
                  { from: '971501234567', id: 'wamid.in1', timestamp: '1760860800', type: 'text', text: { body: 'Hi, price?' } },
                  { from: '971501234567', id: 'wamid.in2', timestamp: '1760860801', type: 'button', button: { text: 'Interested' } },
                  { from: '971501234567', id: 'wamid.in3', timestamp: '1760860802', type: 'image', image: { id: 'm1' } },
                ],
                statuses: [
                  { id: 'wamid.out1', status: 'delivered', recipient_id: '971501234567' },
                  { id: 'wamid.out2', status: 'failed', errors: [{ code: 131026 }] },
                  { id: 'wamid.out3', status: 'deleted' },
                ],
              },
            },
          ],
        },
      ],
    }
    expect(parseWebhook(payload)).toEqual([
      { kind: 'message', from: '971501234567', waMessageId: 'wamid.in1', body: 'Hi, price?', timestamp: 1760860800000 },
      { kind: 'message', from: '971501234567', waMessageId: 'wamid.in2', body: 'Interested', timestamp: 1760860801000 },
      { kind: 'message', from: '971501234567', waMessageId: 'wamid.in3', body: '[image]', timestamp: 1760860802000 },
      { kind: 'status', waMessageId: 'wamid.out1', status: 'delivered' },
      { kind: 'status', waMessageId: 'wamid.out2', status: 'failed', errorCode: 131026 },
    ])
  })

  it('returns an empty list for unrelated payloads', () => {
    expect(parseWebhook(null)).toEqual([])
    expect(parseWebhook({ entry: [{ changes: [{ value: {} }] }] })).toEqual([])
  })
})
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/whatsapp/webhook.test.ts`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 3: Implementasi `src/lib/whatsapp/webhook.ts`**

```ts
import { createHmac, timingSafeEqual } from 'node:crypto'

export type WaEvent =
  | { kind: 'message'; from: string; waMessageId: string; body: string; timestamp: number }
  | {
      kind: 'status'
      waMessageId: string
      status: 'sent' | 'delivered' | 'read' | 'failed'
      errorCode?: number
    }

type InboundMessage = {
  from: string
  id: string
  timestamp: string
  type: string
  text?: { body: string }
  button?: { text: string }
  interactive?: { button_reply?: { title: string }; list_reply?: { title: string } }
}

type InboundStatus = { id: string; status: string; errors?: { code: number }[] }

type Payload = {
  entry?: { changes?: { value?: { messages?: InboundMessage[]; statuses?: InboundStatus[] } }[] }[]
}

const STATUSES = new Set(['sent', 'delivered', 'read', 'failed'])

export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith('sha256=')) return false
  const given = Buffer.from(header.slice('sha256='.length), 'hex')
  const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest()
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export function verifyChallenge(params: URLSearchParams, verifyToken: string): string | null {
  if (params.get('hub.mode') !== 'subscribe') return null
  if (params.get('hub.verify_token') !== verifyToken) return null
  return params.get('hub.challenge')
}

function messageBody(m: InboundMessage): string {
  return (
    m.text?.body ??
    m.button?.text ??
    m.interactive?.button_reply?.title ??
    m.interactive?.list_reply?.title ??
    `[${m.type}]`
  )
}

export function parseWebhook(payload: unknown): WaEvent[] {
  const events: WaEvent[] = []
  for (const entry of (payload as Payload | null)?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const m of change.value?.messages ?? []) {
        events.push({
          kind: 'message',
          from: m.from,
          waMessageId: m.id,
          body: messageBody(m),
          timestamp: Number(m.timestamp) * 1000,
        })
      }
      for (const s of change.value?.statuses ?? []) {
        if (!STATUSES.has(s.status)) continue
        const errorCode = s.errors?.[0]?.code
        events.push({
          kind: 'status',
          waMessageId: s.id,
          status: s.status as 'sent' | 'delivered' | 'read' | 'failed',
          ...(errorCode !== undefined ? { errorCode } : {}),
        })
      }
    }
  }
  return events
}
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/whatsapp/webhook.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/whatsapp/webhook.ts tests/whatsapp/webhook.test.ts
git commit -m "feat: verify and parse WhatsApp webhooks

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Aturan jadwal kirim

**Files:**
- Create: `src/lib/queue/schedule.ts`, `tests/queue/schedule.test.ts`

**Interfaces:**
- Consumes: `Settings` (`settings/repo.ts`).
- Produces:
  - `type SendRules = Pick<Settings, 'minDelaySec' | 'maxDelaySec' | 'startHour' | 'endHour'>`
  - `localHour(date: Date, timeZone: string): number` (0–23)
  - `isWithinWorkingHours(now: Date, timeZone: string | null, rules: SendRules): boolean` — `null` → selalu `true`
  - `nextWorkingStart(now: Date, timeZone: string, rules: SendRules): Date` — awal slot 15 menit pertama di jam kerja
  - `pickDelayMs(rules: SendRules, rand?: () => number): number`

- [ ] **Step 1: Tulis failing test**

`tests/queue/schedule.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import {
  isWithinWorkingHours,
  localHour,
  nextWorkingStart,
  pickDelayMs,
} from '@/lib/queue/schedule'

const rules = { minDelaySec: 30, maxDelaySec: 90, startHour: 9, endHour: 17 }

describe('schedule', () => {
  it('computes the local hour in a timezone', () => {
    expect(localHour(new Date('2026-10-19T12:00:00Z'), 'Asia/Dubai')).toBe(16)
    expect(localHour(new Date('2026-10-19T12:00:00Z'), 'America/New_York')).toBe(8)
  })

  it('checks working hours with an exclusive end', () => {
    expect(isWithinWorkingHours(new Date('2026-10-19T06:00:00Z'), 'Asia/Dubai', rules)).toBe(true) // 10:00
    expect(isWithinWorkingHours(new Date('2026-10-19T03:00:00Z'), 'Asia/Dubai', rules)).toBe(false) // 07:00
    expect(isWithinWorkingHours(new Date('2026-10-19T13:00:00Z'), 'Asia/Dubai', rules)).toBe(false) // 17:00
    expect(isWithinWorkingHours(new Date('2026-10-19T03:00:00Z'), null, rules)).toBe(true)
  })

  it('finds the next working start', () => {
    // 07:00 Dubai -> 09:00 Dubai the same day
    expect(nextWorkingStart(new Date('2026-10-19T03:00:00Z'), 'Asia/Dubai', rules).toISOString()).toBe(
      '2026-10-19T05:00:00.000Z',
    )
    // 18:10 Dubai -> 09:00 Dubai the next day
    expect(nextWorkingStart(new Date('2026-10-19T14:10:00Z'), 'Asia/Dubai', rules).toISOString()).toBe(
      '2026-10-20T05:00:00.000Z',
    )
  })

  it('picks a delay within the configured range', () => {
    expect(pickDelayMs(rules, () => 0)).toBe(30_000)
    expect(pickDelayMs(rules, () => 1)).toBe(90_000)
    expect(pickDelayMs(rules, () => 0.5)).toBe(60_000)
  })
})
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/queue/schedule.test.ts`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 3: Implementasi `src/lib/queue/schedule.ts`**

```ts
import type { Settings } from '@/lib/settings/repo'

export type SendRules = Pick<Settings, 'minDelaySec' | 'maxDelaySec' | 'startHour' | 'endHour'>

const SLOT_MS = 15 * 60_000
const MAX_LOOKAHEAD_SLOTS = 4 * 48

export function localHour(date: Date, timeZone: string): number {
  const hour = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(date)
  return Number(hour)
}

export function isWithinWorkingHours(now: Date, timeZone: string | null, rules: SendRules): boolean {
  if (!timeZone) return true
  const hour = localHour(now, timeZone)
  return hour >= rules.startHour && hour < rules.endHour
}

export function nextWorkingStart(now: Date, timeZone: string, rules: SendRules): Date {
  const base = Math.floor(now.getTime() / SLOT_MS) * SLOT_MS
  for (let i = 1; i <= MAX_LOOKAHEAD_SLOTS; i++) {
    const candidate = new Date(base + i * SLOT_MS)
    if (isWithinWorkingHours(candidate, timeZone, rules)) return candidate
  }
  return new Date(now.getTime() + 24 * 60 * 60_000)
}

export function pickDelayMs(rules: SendRules, rand: () => number = Math.random): number {
  return Math.round((rules.minDelaySec + rand() * (rules.maxDelaySec - rules.minDelaySec)) * 1000)
}
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/queue/schedule.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/queue/schedule.ts tests/queue/schedule.test.ts
git commit -m "feat: add send scheduling rules (working hours, delay)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Kampanye

**Files:**
- Create: `src/lib/campaigns/repo.ts`, `tests/campaigns/repo.test.ts`

**Interfaces:**
- Consumes: tabel `campaigns`, `outbox`, `leads`, `optOuts`; tipe `Campaign`, `Lead`, `VariableSource`.
- Produces:
  - `buildTemplateParams(vars: VariableSource[], lead: Pick<Lead, 'name' | 'city' | 'category'>): string[]` — nilai kosong diganti `-` (WhatsApp menolak parameter kosong).
  - `type CreateCampaignInput = { name: string; templateName: string; templateLang: string; variables: VariableSource[]; leadIds: number[] }`
  - `createCampaign(db: Db, input: CreateCampaignInput, now?: Date): { campaignId: number; queued: number; skipped: number }` — hanya lead `status = active`, `waStatus = new`, punya `phoneE164`, tidak di `opt_outs`, dan belum punya baris outbox. Lead yang masuk antrian → `waStatus = queued`.
  - `setCampaignStatus(db: Db, id: number, status: 'running' | 'paused'): void` — tidak mengubah kampanye `done`.
  - `finishCampaignIfEmpty(db: Db, campaignId: number): void` — `running` → `done` bila tidak ada outbox `pending`/`sending`.
  - `type CampaignSummary = Campaign & { pending: number; sent: number; failed: number }`
  - `listCampaigns(db: Db): CampaignSummary[]` (terbaru dulu)
  - `listEligibleLeads(db: Db): Lead[]`

- [ ] **Step 1: Tulis failing test**

`tests/campaigns/repo.test.ts`:
```ts
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  buildTemplateParams,
  createCampaign,
  finishCampaignIfEmpty,
  listCampaigns,
  listEligibleLeads,
  setCampaignStatus,
} from '@/lib/campaigns/repo'
import { campaigns, leads, optOuts, outbox } from '@/lib/db/schema'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

const base = {
  name: 'UAE charcoal',
  templateName: 'intro',
  templateLang: 'en_US',
  variables: [{ field: 'name' as const }, { field: 'city' as const }],
}

describe('buildTemplateParams', () => {
  it('maps fields and fixed text, replacing blanks with "-"', () => {
    expect(
      buildTemplateParams([{ field: 'name' }, { field: 'city' }, { text: 'charcoal' }, { field: 'category' }], {
        name: 'Acme',
        city: null,
        category: '  ',
      }),
    ).toEqual(['Acme', '-', 'charcoal', '-'])
  })
})

describe('createCampaign', () => {
  it('queues only eligible leads', () => {
    const db = testDb()
    const ok = insertLead(db)
    const noPhone = insertLead(db, { phoneE164: null, waStatus: 'no_phone' })
    const optedOutStatus = insertLead(db, { status: 'opted_out' })
    const optedOutPhone = insertLead(db)
    db.insert(optOuts).values({ phoneE164: optedOutPhone.phoneE164!, reason: 'keyword' }).run()
    const first = createCampaign(db, { ...base, leadIds: [ok.id] })
    const again = insertLead(db)

    const res = createCampaign(db, {
      ...base,
      leadIds: [ok.id, noPhone.id, optedOutStatus.id, optedOutPhone.id, again.id],
    })

    expect(first).toMatchObject({ queued: 1, skipped: 0 })
    expect(res).toMatchObject({ queued: 1, skipped: 4 })
    const rows = db.select().from(outbox).where(eq(outbox.campaignId, res.campaignId)).all()
    expect(rows.map((r) => r.leadId)).toEqual([again.id])
    expect(rows[0].status).toBe('pending')
    expect(db.select().from(leads).where(eq(leads.id, again.id)).get()!.waStatus).toBe('queued')
    expect(db.select().from(campaigns).where(eq(campaigns.id, res.campaignId)).get()!.variableMap).toEqual(
      base.variables,
    )
  })
})

describe('campaign status & summaries', () => {
  it('pauses, resumes, finishes and counts', () => {
    const db = testDb()
    const a = insertLead(db)
    const b = insertLead(db)
    const { campaignId } = createCampaign(db, { ...base, leadIds: [a.id, b.id] })

    setCampaignStatus(db, campaignId, 'paused')
    expect(listCampaigns(db)[0]).toMatchObject({ status: 'paused', pending: 2, sent: 0, failed: 0 })
    setCampaignStatus(db, campaignId, 'running')

    db.update(outbox).set({ status: 'sent' }).where(eq(outbox.leadId, a.id)).run()
    finishCampaignIfEmpty(db, campaignId)
    expect(listCampaigns(db)[0].status).toBe('running')

    db.update(outbox).set({ status: 'failed' }).where(eq(outbox.leadId, b.id)).run()
    finishCampaignIfEmpty(db, campaignId)
    expect(listCampaigns(db)[0]).toMatchObject({ status: 'done', pending: 0, sent: 1, failed: 1 })

    setCampaignStatus(db, campaignId, 'running')
    expect(listCampaigns(db)[0].status).toBe('done')
  })

  it('lists eligible leads only', () => {
    const db = testDb()
    const ok = insertLead(db)
    insertLead(db, { waStatus: 'contacted' })
    insertLead(db, { phoneE164: null, waStatus: 'no_phone' })
    insertLead(db, { status: 'opted_out' })
    expect(listEligibleLeads(db).map((l) => l.id)).toEqual([ok.id])
  })
})
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/campaigns`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 3: Implementasi `src/lib/campaigns/repo.ts`**

```ts
import { and, count, desc, eq, inArray, isNotNull, ne } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  campaigns,
  leads,
  optOuts,
  outbox,
  type Campaign,
  type Lead,
  type VariableSource,
} from '@/lib/db/schema'

export type CreateCampaignInput = {
  name: string
  templateName: string
  templateLang: string
  variables: VariableSource[]
  leadIds: number[]
}

export type CampaignSummary = Campaign & { pending: number; sent: number; failed: number }

export function buildTemplateParams(
  vars: VariableSource[],
  lead: Pick<Lead, 'name' | 'city' | 'category'>,
): string[] {
  return vars.map((v) => {
    const value = 'text' in v ? v.text : (lead[v.field] ?? '')
    return value.trim() || '-'
  })
}

export function createCampaign(
  db: Db,
  input: CreateCampaignInput,
  now: Date = new Date(),
): { campaignId: number; queued: number; skipped: number } {
  return db.transaction((tx) => {
    const campaignId = tx
      .insert(campaigns)
      .values({
        name: input.name,
        templateName: input.templateName,
        templateLang: input.templateLang,
        variableMap: input.variables,
      })
      .returning({ id: campaigns.id })
      .get().id

    const candidates =
      input.leadIds.length > 0
        ? tx.select().from(leads).where(inArray(leads.id, input.leadIds)).all()
        : []
    const optedOut = new Set(
      tx.select({ phone: optOuts.phoneE164 }).from(optOuts).all().map((r) => r.phone),
    )

    let queued = 0
    for (const lead of candidates) {
      if (lead.status !== 'active' || lead.waStatus !== 'new' || !lead.phoneE164) continue
      if (optedOut.has(lead.phoneE164)) continue
      const result = tx
        .insert(outbox)
        .values({ campaignId, leadId: lead.id, sendAfter: now })
        .onConflictDoNothing()
        .run()
      if (result.changes > 0) {
        queued++
        tx.update(leads).set({ waStatus: 'queued' }).where(eq(leads.id, lead.id)).run()
      }
    }
    return { campaignId, queued, skipped: input.leadIds.length - queued }
  })
}

export function setCampaignStatus(db: Db, id: number, status: 'running' | 'paused'): void {
  db.update(campaigns)
    .set({ status })
    .where(and(eq(campaigns.id, id), ne(campaigns.status, 'done')))
    .run()
}

export function finishCampaignIfEmpty(db: Db, campaignId: number): void {
  const open = db
    .select({ n: count() })
    .from(outbox)
    .where(and(eq(outbox.campaignId, campaignId), inArray(outbox.status, ['pending', 'sending'])))
    .get()
  if ((open?.n ?? 0) === 0) {
    db.update(campaigns)
      .set({ status: 'done' })
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.status, 'running')))
      .run()
  }
}

export function listCampaigns(db: Db): CampaignSummary[] {
  const rows = db.select().from(campaigns).orderBy(desc(campaigns.id)).all()
  const counts = db
    .select({ campaignId: outbox.campaignId, status: outbox.status, n: count() })
    .from(outbox)
    .groupBy(outbox.campaignId, outbox.status)
    .all()
  return rows.map((c) => {
    const n = (status: string) =>
      counts.filter((r) => r.campaignId === c.id && r.status === status).reduce((a, r) => a + r.n, 0)
    return { ...c, pending: n('pending') + n('sending'), sent: n('sent'), failed: n('failed') }
  })
}

export function listEligibleLeads(db: Db): Lead[] {
  return db
    .select()
    .from(leads)
    .where(and(eq(leads.waStatus, 'new'), eq(leads.status, 'active'), isNotNull(leads.phoneE164)))
    .orderBy(desc(leads.id))
    .all()
}
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/campaigns`
Expected: PASS (4 tests). Catatan: di test pertama, `ok` sudah punya outbox dari kampanye `first` dan `waStatus`-nya `queued`, jadi ikut dilewati.

- [ ] **Step 5: Commit**

```bash
git add src/lib/campaigns tests/campaigns
git commit -m "feat: create campaigns and queue eligible leads

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Percakapan & pesan

**Files:**
- Create: `src/lib/conversations/repo.ts`, `tests/conversations/repo.test.ts`, `tests/helpers/fakes.ts`

**Interfaces:**
- Consumes: tabel `conversations`, `messages`, `leads`; `WhatsAppClient`.
- Produces:
  - `REPLY_WINDOW_MS = 24 * 60 * 60_000`
  - `getOrCreateConversation(db: Db, leadId: number, now?: Date): Conversation`
  - `type NewMessage = { conversationId: number; direction: 'in' | 'out'; author: 'lead' | 'ai' | 'human' | 'template'; body: string; waMessageId?: string | null; status?: string | null }`
  - `addMessage(db: Db, msg: NewMessage, now?: Date): Message` — juga memperbarui `conversations.updatedAt`.
  - `isWithinReplyWindow(conv: Pick<Conversation, 'lastInboundAt'>, now: Date): boolean`
  - `setConversationMode(db: Db, id: number, mode: 'ai' | 'human'): void` — `ai` juga mereset `needsHuman = false`.
  - `flagNeedsHuman(db: Db, id: number): void`
  - `type ConversationListItem = Conversation & { leadName: string; leadPhone: string | null; intent: string | null; optedOut: boolean; lastMessage: string | null }`
  - `listConversations(db: Db): ConversationListItem[]` (terbaru diperbarui dulu)
  - `getConversationDetail(db: Db, id: number, now?: Date): { conversation: Conversation; lead: Lead; messages: Message[]; canReply: boolean } | null`
  - `sendManualReply(db: Db, wa: WhatsAppClient, id: number, body: string, now?: Date): Promise<{ ok: true } | { ok: false; error: string }>` — hanya dalam jendela 24 jam, mengubah mode ke `human`.
  - Helper test `fakeWa(fail?: (call: WaCall) => Error | undefined)` → `{ client: WhatsAppClient; calls: WaCall[] }` dengan `type WaCall = { kind: 'template' | 'text'; to: string; name?: string; lang?: string; params?: string[]; body?: string }`.

- [ ] **Step 1: Tulis helper fake WhatsApp**

`tests/helpers/fakes.ts`:
```ts
import type { WhatsAppClient } from '@/lib/whatsapp/client'

export type WaCall = {
  kind: 'template' | 'text'
  to: string
  name?: string
  lang?: string
  params?: string[]
  body?: string
}

export function fakeWa(fail?: (call: WaCall) => Error | undefined) {
  const calls: WaCall[] = []
  const record = async (call: WaCall) => {
    calls.push(call)
    const err = fail?.(call)
    if (err) throw err
    return { messageId: `wamid.out${calls.length}` }
  }
  const client: WhatsAppClient = {
    sendTemplate: (to, t) => record({ kind: 'template', to, name: t.name, lang: t.lang, params: t.params }),
    sendText: (to, body) => record({ kind: 'text', to, body }),
  }
  return { client, calls }
}
```

- [ ] **Step 2: Tulis failing test**

`tests/conversations/repo.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  addMessage,
  flagNeedsHuman,
  getConversationDetail,
  getOrCreateConversation,
  isWithinReplyWindow,
  listConversations,
  sendManualReply,
  setConversationMode,
} from '@/lib/conversations/repo'
import { conversations } from '@/lib/db/schema'
import { testDb } from '../helpers/db'
import { fakeWa } from '../helpers/fakes'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-19T08:00:00Z')
const HOUR = 60 * 60_000

describe('conversations', () => {
  it('creates one conversation per lead', () => {
    const db = testDb()
    const lead = insertLead(db)
    const a = getOrCreateConversation(db, lead.id, NOW)
    const b = getOrCreateConversation(db, lead.id, NOW)
    expect(a.id).toBe(b.id)
    expect(a).toMatchObject({ mode: 'ai', needsHuman: false, aiReplyCount: 0, lastInboundAt: null })
  })

  it('adds messages and lists conversations with the last message', () => {
    const db = testDb()
    const lead = insertLead(db, { name: 'Acme', intent: 'interested' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'out', author: 'template', body: 'Hello Acme' }, NOW)
    const later = new Date(NOW.getTime() + HOUR)
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'Price?', waMessageId: 'wamid.in1' }, later)
    expect(msg).toMatchObject({ body: 'Price?', waMessageId: 'wamid.in1' })
    expect(listConversations(db)[0]).toMatchObject({
      id: conv.id,
      leadName: 'Acme',
      leadPhone: lead.phoneE164,
      intent: 'interested',
      optedOut: false,
      lastMessage: 'Price?',
      updatedAt: later,
    })
  })

  it('switches modes and flags human handoff', () => {
    const db = testDb()
    const conv = getOrCreateConversation(db, insertLead(db).id, NOW)
    flagNeedsHuman(db, conv.id)
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()!.needsHuman).toBe(true)
    setConversationMode(db, conv.id, 'human')
    setConversationMode(db, conv.id, 'ai')
    expect(db.select().from(conversations).where(eq(conversations.id, conv.id)).get()).toMatchObject({
      mode: 'ai',
      needsHuman: false,
    })
  })

  it('computes the 24h reply window', () => {
    expect(isWithinReplyWindow({ lastInboundAt: null }, NOW)).toBe(false)
    expect(isWithinReplyWindow({ lastInboundAt: new Date(NOW.getTime() - 23 * HOUR) }, NOW)).toBe(true)
    expect(isWithinReplyWindow({ lastInboundAt: new Date(NOW.getTime() - 25 * HOUR) }, NOW)).toBe(false)
  })

  it('sends a manual reply only inside the window', async () => {
    const db = testDb()
    const lead = insertLead(db)
    const conv = getOrCreateConversation(db, lead.id, NOW)
    const wa = fakeWa()

    expect(await sendManualReply(db, wa.client, conv.id, 'Hi', NOW)).toEqual({
      ok: false,
      error: 'Di luar jendela 24 jam: hanya template yang boleh dikirim',
    })

    db.update(conversations).set({ lastInboundAt: new Date(NOW.getTime() - HOUR) }).where(eq(conversations.id, conv.id)).run()
    expect(await sendManualReply(db, wa.client, conv.id, 'Hi there', NOW)).toEqual({ ok: true })
    expect(wa.calls).toEqual([{ kind: 'text', to: lead.phoneE164, body: 'Hi there' }])
    const detail = getConversationDetail(db, conv.id, NOW)!
    expect(detail.conversation.mode).toBe('human')
    expect(detail.canReply).toBe(true)
    expect(detail.messages.at(-1)).toMatchObject({ author: 'human', body: 'Hi there', waMessageId: 'wamid.out1' })
  })
})
```

- [ ] **Step 3: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/conversations`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 4: Implementasi `src/lib/conversations/repo.ts`**

```ts
import { asc, desc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  conversations,
  leads,
  messages,
  type Conversation,
  type Lead,
  type Message,
} from '@/lib/db/schema'
import type { WhatsAppClient } from '@/lib/whatsapp/client'

export const REPLY_WINDOW_MS = 24 * 60 * 60_000

export type NewMessage = {
  conversationId: number
  direction: 'in' | 'out'
  author: 'lead' | 'ai' | 'human' | 'template'
  body: string
  waMessageId?: string | null
  status?: string | null
}

export type ConversationListItem = Conversation & {
  leadName: string
  leadPhone: string | null
  intent: string | null
  optedOut: boolean
  lastMessage: string | null
}

export function getOrCreateConversation(db: Db, leadId: number, now: Date = new Date()): Conversation {
  db.insert(conversations)
    .values({ leadId, updatedAt: now })
    .onConflictDoNothing({ target: conversations.leadId })
    .run()
  return db.select().from(conversations).where(eq(conversations.leadId, leadId)).get()!
}

export function addMessage(db: Db, msg: NewMessage, now: Date = new Date()): Message {
  const row = db
    .insert(messages)
    .values({
      conversationId: msg.conversationId,
      direction: msg.direction,
      author: msg.author,
      body: msg.body,
      waMessageId: msg.waMessageId ?? null,
      status: msg.status ?? null,
      createdAt: now,
    })
    .returning()
    .get()
  db.update(conversations).set({ updatedAt: now }).where(eq(conversations.id, msg.conversationId)).run()
  return row
}

export function isWithinReplyWindow(conv: Pick<Conversation, 'lastInboundAt'>, now: Date): boolean {
  return conv.lastInboundAt !== null && now.getTime() - conv.lastInboundAt.getTime() <= REPLY_WINDOW_MS
}

export function setConversationMode(db: Db, id: number, mode: 'ai' | 'human'): void {
  db.update(conversations)
    .set(mode === 'ai' ? { mode, needsHuman: false } : { mode })
    .where(eq(conversations.id, id))
    .run()
}

export function flagNeedsHuman(db: Db, id: number): void {
  db.update(conversations).set({ needsHuman: true }).where(eq(conversations.id, id)).run()
}

export function listConversations(db: Db): ConversationListItem[] {
  const rows = db
    .select({ conversation: conversations, lead: leads })
    .from(conversations)
    .innerJoin(leads, eq(conversations.leadId, leads.id))
    .orderBy(desc(conversations.updatedAt))
    .all()
  return rows.map(({ conversation, lead }) => {
    const last = db
      .select({ body: messages.body })
      .from(messages)
      .where(eq(messages.conversationId, conversation.id))
      .orderBy(desc(messages.id))
      .get()
    return {
      ...conversation,
      leadName: lead.name,
      leadPhone: lead.phoneE164,
      intent: lead.intent,
      optedOut: lead.status === 'opted_out',
      lastMessage: last?.body ?? null,
    }
  })
}

export function getConversationDetail(
  db: Db,
  id: number,
  now: Date = new Date(),
): { conversation: Conversation; lead: Lead; messages: Message[]; canReply: boolean } | null {
  const row = db
    .select({ conversation: conversations, lead: leads })
    .from(conversations)
    .innerJoin(leads, eq(conversations.leadId, leads.id))
    .where(eq(conversations.id, id))
    .get()
  if (!row) return null
  const list = db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, id))
    .orderBy(asc(messages.id))
    .all()
  return {
    ...row,
    messages: list,
    canReply: row.lead.status === 'active' && isWithinReplyWindow(row.conversation, now),
  }
}

export async function sendManualReply(
  db: Db,
  wa: WhatsAppClient,
  id: number,
  body: string,
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  const detail = getConversationDetail(db, id, now)
  if (!detail) return { ok: false, error: 'Percakapan tidak ditemukan' }
  if (!detail.lead.phoneE164) return { ok: false, error: 'Lead tidak punya nomor' }
  if (!detail.canReply) {
    return { ok: false, error: 'Di luar jendela 24 jam: hanya template yang boleh dikirim' }
  }
  const { messageId } = await wa.sendText(detail.lead.phoneE164, body)
  addMessage(db, { conversationId: id, direction: 'out', author: 'human', body, waMessageId: messageId, status: 'sent' }, now)
  setConversationMode(db, id, 'human')
  return { ok: true }
}
```

- [ ] **Step 5: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/conversations`
Expected: PASS (5 tests).

- [ ] **Step 6: Commit**

```bash
git add src/lib/conversations tests/conversations tests/helpers/fakes.ts
git commit -m "feat: add conversations, messages and manual replies

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
