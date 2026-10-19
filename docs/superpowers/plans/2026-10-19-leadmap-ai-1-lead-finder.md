# LeadMap-AI — Plan 1: Lead Finder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Web app lokal untuk mencari lead bisnis dari Google Places (kata kunci + negara + kota opsional, radius otomatis, sampai 500 hasil) lalu menyimpan lead terpilih ke SQLite.

**Architecture:** Next.js (App Router) untuk UI + API routes; SQLite via Drizzle ORM yang dipakai bersama oleh web dan satu proses worker. Worker menjalankan job pencarian "sapu kota" (kota terbesar dulu, dedupe `place_id`, berhenti di batas hasil, bisa dilanjutkan dari `cursor`). Modul di `src/lib/` tidak bergantung pada Next.js dan dites dengan Vitest, API eksternal di-mock.

**Tech Stack:** Node 24, TypeScript, Next.js (latest), React, Tailwind CSS v4, Drizzle ORM + better-sqlite3, zod, libphonenumber-js, @photostructure/tz-lookup, Vitest, tsx, drizzle-kit.

**Spec:** `docs/superpowers/specs/2026-10-19-leadmap-ai-design.md` (bagian 1–5, 7, 8). Plan 2 (`2026-10-19-leadmap-ai-2-outreach-bot.md`) membangun di atas plan ini.

## Global Constraints

- Single user, tanpa login.
- Database: SQLite file `DATABASE_PATH` (default `./data/leadmap.db`), mode WAL, `busy_timeout = 5000`.
- Google Places API (New) Text Search: `POST https://places.googleapis.com/v1/places:searchText`, `pageSize` 20, maksimal 3 halaman (60 hasil) per query, `languageCode: "id"`, `regionCode` = kode negara.
- `locationBias.circle.radius` maksimal 50.000 m. `autoRadius`: populasi < 100.000 → 10 km; < 1.000.000 → 25 km; ≥ 1.000.000 → 50 km.
- Opsi "Maksimal hasil": 20 / 60 / 100 / 250 / 500. Opsi radius manual: 5 / 10 / 25 / 50 km (hanya jika kota dipilih).
- Hanya place dengan `businessStatus` `OPERATIONAL` (atau tanpa status) yang disimpan.
- `wa_status` lead: `new` | `queued` | `contacted` | `invalid` | `skipped_landline` | `no_phone`. Nomor `FIXED_LINE` → `skipped_landline`; tanpa nomor valid → `no_phone`.
- Data kota: top 200 kota per negara berdasarkan populasi dari GeoNames `cities15000`, disimpan di `data/cities/<ISO2>.json`.
- Teks UI dalam Bahasa Indonesia.
- Commit message diakhiri baris `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Semua perintah dijalankan dari root repo `D:\PROJECT\LEADMAP-AI` (Git Bash).

## File Structure

```
package.json, tsconfig.json, next.config.ts, postcss.config.mjs, vitest.config.ts,
drizzle.config.ts, .gitignore, .env.example
drizzle/                         # migrasi SQL hasil drizzle-kit
data/cities/<ISO2>.json          # data kota (Task 12)
scripts/
  build-cities.ts                # GeoNames -> data/cities
  worker.ts                      # loop worker
src/
  app/
    layout.tsx, page.tsx, globals.css
    search/page.tsx              # form + tabel hasil (client)
    leads/page.tsx               # daftar lead tersimpan (server)
    api/countries/route.ts
    api/cities/route.ts
    api/searches/route.ts
    api/searches/[id]/route.ts
    api/leads/route.ts
  lib/
    env.ts                       # requireEnv
    db/schema.ts                 # tabel searches, search_results, leads
    db/client.ts                 # createDb, getDb (+ migrate)
    phone/normalize.ts           # E.164 + tipe nomor
    places/types.ts              # tipe Places + City + NormalizedPlace
    places/client.ts             # Text Search client + retry
    places/cities.ts             # parser GeoNames, loadCities, listCountries, autoRadius
    places/sweep.ts              # algoritma sapu kota + normalizePlace
    searches/input.ts            # validasi input form (zod)
    searches/run.ts              # createSearch, claimNextSearch, runSearchJob, getSearchWithResults
    leads/repo.ts                # saveLeads, listLeads
  worker/tick.ts                 # satu putaran worker
tests/
  helpers/db.ts
  db/schema.test.ts
  phone/normalize.test.ts
  places/cities.test.ts
  places/client.test.ts
  places/sweep.test.ts
  searches/input.test.ts
  searches/run.test.ts
  leads/repo.test.ts
  worker/tick.test.ts
```

---

### Task 1: Scaffold proyek

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `vitest.config.ts`, `.gitignore`, `.env.example`, `src/app/globals.css`, `src/app/layout.tsx`, `src/app/page.tsx`, `src/lib/env.ts`, `tests/env.test.ts`

**Interfaces:**
- Produces: alias import `@/` → `src/`; skrip npm `dev`, `build`, `start`, `worker`, `test`, `typecheck`, `db:generate`, `cities`; `requireEnv(name: string): string`.

> Catatan: `create-next-app` tidak dipakai karena nama folder `LEADMAP-AI` (huruf besar) ditolak aturan nama npm. Setup dibuat manual.

- [ ] **Step 1: Buat `package.json`**

```json
{
  "name": "leadmap-ai",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "worker": "tsx --env-file-if-exists=.env.local scripts/worker.ts",
    "test": "vitest run",
    "typecheck": "tsc --noEmit",
    "db:generate": "drizzle-kit generate",
    "cities": "tsx scripts/build-cities.ts"
  }
}
```

- [ ] **Step 2: Install dependency**

```bash
npm install next@latest react@latest react-dom@latest drizzle-orm better-sqlite3 zod libphonenumber-js @photostructure/tz-lookup
```

```bash
npm install -D typescript @types/node @types/react @types/react-dom @types/better-sqlite3 tailwindcss @tailwindcss/postcss vitest drizzle-kit tsx
```

Expected: keduanya selesai tanpa error. Kalau `better-sqlite3` gagal build native, pastikan versi ≥ 12 (punya prebuilt untuk Node 24).

- [ ] **Step 3: Buat file konfigurasi**

`tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["dom", "dom.iterable", "esnext"],
    "allowJs": false,
    "skipLibCheck": true,
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "module": "esnext",
    "moduleResolution": "bundler",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "preserve",
    "incremental": true,
    "plugins": [{ "name": "next" }],
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```

`next.config.ts`:
```ts
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  serverExternalPackages: ['better-sqlite3'],
}

export default nextConfig
```

`postcss.config.mjs`:
```js
export default {
  plugins: { '@tailwindcss/postcss': {} },
}
```

`vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
})
```

`.gitignore`:
```
node_modules/
.next/
next-env.d.ts
*.tsbuildinfo
.env*.local
data/*.db
data/*.db-*
data/raw/
```

`.env.example`:
```
GOOGLE_PLACES_API_KEY=
DATABASE_PATH=./data/leadmap.db
```

- [ ] **Step 4: Tulis failing test untuk `requireEnv`**

`tests/env.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest'
import { requireEnv } from '@/lib/env'

describe('requireEnv', () => {
  afterEach(() => {
    delete process.env.LEADMAP_TEST_VAR
  })

  it('returns the value when set', () => {
    process.env.LEADMAP_TEST_VAR = 'abc'
    expect(requireEnv('LEADMAP_TEST_VAR')).toBe('abc')
  })

  it('throws a clear error when missing', () => {
    expect(() => requireEnv('LEADMAP_TEST_VAR')).toThrow('Missing environment variable LEADMAP_TEST_VAR')
  })
})
```

- [ ] **Step 5: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/env.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/env"`.

- [ ] **Step 6: Implementasi `src/lib/env.ts`**

```ts
export function requireEnv(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}
```

- [ ] **Step 7: Buat layout dan halaman awal**

`src/app/globals.css`:
```css
@import "tailwindcss";

body {
  background: #0f172a;
}
```

`src/app/layout.tsx`:
```tsx
import type { Metadata } from 'next'
import Link from 'next/link'
import './globals.css'

export const metadata: Metadata = { title: 'LeadMap-AI' }

const NAV = [
  { href: '/search', label: 'Cari Lead' },
  { href: '/leads', label: 'Lead Tersimpan' },
]

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body className="min-h-screen text-slate-800">
        <header className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-4 text-slate-100">
          <span className="font-semibold">LeadMap-AI</span>
          <nav className="flex gap-4 text-sm">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="hover:text-amber-400">
                {item.label}
              </Link>
            ))}
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-4 pb-12">{children}</main>
      </body>
    </html>
  )
}
```

`src/app/page.tsx`:
```tsx
import { redirect } from 'next/navigation'

export default function Home() {
  redirect('/search')
}
```

- [ ] **Step 8: Verifikasi test, typecheck, build**

Run: `npm test`
Expected: PASS (2 tests).

Run: `npm run build`
Expected: build sukses (route `/` muncul di output). Ini juga membuat `next-env.d.ts`.

Run: `npm run typecheck`
Expected: tanpa error.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "chore: scaffold Next.js app with Tailwind and Vitest

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Skema database & client

**Files:**
- Create: `drizzle.config.ts`, `src/lib/db/schema.ts`, `src/lib/db/client.ts`, `tests/helpers/db.ts`, `tests/db/schema.test.ts`, `drizzle/` (generated)

**Interfaces:**
- Produces:
  - Tabel Drizzle `searches`, `searchResults`, `leads`; tipe `Search`, `SearchResult`, `Lead`; konstanta `WA_STATUSES`.
  - `type Db = BetterSQLite3Database<typeof schema>`
  - `createDb(file: string): Db` — membuka DB, set pragma, menjalankan migrasi dari `./drizzle`.
  - `getDb(): Db` — singleton dari `DATABASE_PATH`.
  - `testDb(): Db` (helper test) — DB `:memory:` yang sudah dimigrasi.

- [ ] **Step 1: Tulis skema `src/lib/db/schema.ts`**

```ts
import { integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date())

export const searches = sqliteTable('searches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  keyword: text('keyword').notNull(),
  country: text('country').notNull(),
  city: text('city'),
  radiusM: integer('radius_m'),
  maxResults: integer('max_results').notNull(),
  status: text('status', { enum: ['queued', 'running', 'done', 'failed'] })
    .notNull()
    .default('queued'),
  cursor: integer('cursor').notNull().default(0),
  resultCount: integer('result_count').notNull().default(0),
  error: text('error'),
  createdAt: createdAt(),
})

export const searchResults = sqliteTable(
  'search_results',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    searchId: integer('search_id')
      .notNull()
      .references(() => searches.id, { onDelete: 'cascade' }),
    placeId: text('place_id').notNull(),
    name: text('name').notNull(),
    address: text('address'),
    category: text('category'),
    city: text('city'),
    lat: real('lat'),
    lng: real('lng'),
    phoneRaw: text('phone_raw'),
    website: text('website'),
  },
  (t) => [uniqueIndex('search_results_search_place').on(t.searchId, t.placeId)],
)

export const WA_STATUSES = [
  'new',
  'queued',
  'contacted',
  'invalid',
  'skipped_landline',
  'no_phone',
] as const

export const leads = sqliteTable('leads', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  placeId: text('place_id').notNull().unique(),
  name: text('name').notNull(),
  address: text('address'),
  category: text('category'),
  city: text('city'),
  country: text('country').notNull(),
  lat: real('lat'),
  lng: real('lng'),
  timezone: text('timezone'),
  phoneE164: text('phone_e164'),
  phoneType: text('phone_type').notNull().default('unknown'),
  website: text('website'),
  waStatus: text('wa_status', { enum: WA_STATUSES }).notNull().default('new'),
  intent: text('intent'),
  status: text('status', { enum: ['active', 'opted_out'] }).notNull().default('active'),
  sourceSearchId: integer('source_search_id').references(() => searches.id, {
    onDelete: 'set null',
  }),
  createdAt: createdAt(),
})

export type Search = typeof searches.$inferSelect
export type SearchResult = typeof searchResults.$inferSelect
export type Lead = typeof leads.$inferSelect
```

- [ ] **Step 2: Buat `drizzle.config.ts` dan generate migrasi**

```ts
import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'sqlite',
  schema: './src/lib/db/schema.ts',
  out: './drizzle',
})
```

Run: `npx drizzle-kit generate --name init`
Expected: file `drizzle/0000_init.sql` dan `drizzle/meta/` terbentuk.

- [ ] **Step 3: Tulis failing test**

`tests/helpers/db.ts`:
```ts
import { createDb } from '@/lib/db/client'

export function testDb() {
  return createDb(':memory:')
}
```

`tests/db/schema.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { searchResults, searches } from '@/lib/db/schema'
import { testDb } from '../helpers/db'

describe('database', () => {
  it('migrates and stores a search with defaults', () => {
    const db = testDb()
    const row = db
      .insert(searches)
      .values({ keyword: 'charcoal', country: 'US', maxResults: 100 })
      .returning()
      .get()
    expect(row.status).toBe('queued')
    expect(row.cursor).toBe(0)
    expect(row.createdAt).toBeInstanceOf(Date)
  })

  it('rejects duplicate place per search', () => {
    const db = testDb()
    const s = db
      .insert(searches)
      .values({ keyword: 'k', country: 'US', maxResults: 20 })
      .returning()
      .get()
    db.insert(searchResults).values({ searchId: s.id, placeId: 'p1', name: 'A' }).run()
    expect(() =>
      db.insert(searchResults).values({ searchId: s.id, placeId: 'p1', name: 'A' }).run(),
    ).toThrow()
    const rows = db.select().from(searchResults).where(eq(searchResults.searchId, s.id)).all()
    expect(rows).toHaveLength(1)
  })
})
```

- [ ] **Step 4: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/db`
Expected: FAIL — `Failed to resolve import "@/lib/db/client"`.

- [ ] **Step 5: Implementasi `src/lib/db/client.ts`**

```ts
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import * as schema from './schema'

export type Db = BetterSQLite3Database<typeof schema>

export function createDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true })
  const sqlite = new Database(file)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('busy_timeout = 5000')
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle({ client: sqlite, schema })
  migrate(db, { migrationsFolder: path.join(process.cwd(), 'drizzle') })
  return db
}

const globalForDb = globalThis as unknown as { __leadmapDb?: Db }

export function getDb(): Db {
  globalForDb.__leadmapDb ??= createDb(process.env.DATABASE_PATH ?? './data/leadmap.db')
  return globalForDb.__leadmapDb
}
```

- [ ] **Step 6: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/db`
Expected: PASS (2 tests).

- [ ] **Step 7: Commit**

```bash
git add drizzle.config.ts drizzle src/lib/db tests/helpers tests/db
git commit -m "feat: add SQLite schema for searches, results and leads

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Normalisasi nomor telepon

**Files:**
- Create: `src/lib/phone/normalize.ts`, `tests/phone/normalize.test.ts`

**Interfaces:**
- Produces:
  - `type PhoneType = 'mobile' | 'fixed_line' | 'fixed_line_or_mobile' | 'unknown'`
  - `normalizePhone(raw: string | null | undefined, country: string): { e164: string | null; type: PhoneType }`

- [ ] **Step 1: Tulis failing test**

`tests/phone/normalize.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { normalizePhone } from '@/lib/phone/normalize'

describe('normalizePhone', () => {
  it('normalizes an international US number', () => {
    expect(normalizePhone('+1 650-253-0000', 'US')).toEqual({
      e164: '+16502530000',
      type: 'fixed_line_or_mobile',
    })
  })

  it('uses the country for national numbers', () => {
    expect(normalizePhone('0812-3456-7890', 'ID')).toEqual({
      e164: '+6281234567890',
      type: 'mobile',
    })
  })

  it('detects UAE mobile and landline numbers', () => {
    expect(normalizePhone('+971 50 123 4567', 'AE').type).toBe('mobile')
    expect(normalizePhone('04 234 5678', 'AE')).toEqual({
      e164: '+97142345678',
      type: 'fixed_line',
    })
  })

  it('returns null for missing or invalid numbers', () => {
    expect(normalizePhone(null, 'US')).toEqual({ e164: null, type: 'unknown' })
    expect(normalizePhone('12', 'US')).toEqual({ e164: null, type: 'unknown' })
  })
})
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/phone`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 3: Implementasi `src/lib/phone/normalize.ts`**

```ts
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max'

export type PhoneType = 'mobile' | 'fixed_line' | 'fixed_line_or_mobile' | 'unknown'

const TYPE_MAP: Record<string, PhoneType> = {
  MOBILE: 'mobile',
  FIXED_LINE: 'fixed_line',
  FIXED_LINE_OR_MOBILE: 'fixed_line_or_mobile',
}

export function normalizePhone(
  raw: string | null | undefined,
  country: string,
): { e164: string | null; type: PhoneType } {
  if (!raw) return { e164: null, type: 'unknown' }
  const parsed = parsePhoneNumberFromString(raw, country.toUpperCase() as CountryCode)
  if (!parsed || !parsed.isValid()) return { e164: null, type: 'unknown' }
  const type = TYPE_MAP[parsed.getType() ?? ''] ?? 'unknown'
  return { e164: parsed.number, type }
}
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/phone`
Expected: PASS (4 tests). Kalau satu nomor contoh dianggap tidak valid oleh metadata libphonenumber versi terbaru, ganti dengan nomor lain yang valid untuk tipe yang sama. Jangan ubah logikanya.

- [ ] **Step 5: Commit**

```bash
git add src/lib/phone tests/phone
git commit -m "feat: normalize phone numbers to E.164 with line type

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Data kota & radius otomatis

**Files:**
- Create: `src/lib/places/types.ts`, `src/lib/places/cities.ts`, `scripts/build-cities.ts`, `tests/places/cities.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  ```ts
  export type City = { name: string; lat: number; lng: number; population: number }
  export type PlaceResult = { id: string; displayName?: { text: string }; formattedAddress?: string; addressComponents?: { longText: string; shortText: string; types: string[] }[]; location?: { latitude: number; longitude: number }; primaryTypeDisplayName?: { text: string }; nationalPhoneNumber?: string; internationalPhoneNumber?: string; websiteUri?: string; businessStatus?: string }
  export type TextSearchRequest = { textQuery: string; regionCode: string; languageCode: string; pageSize: number; pageToken?: string; locationBias?: { circle: { center: { latitude: number; longitude: number }; radius: number } } }
  export type TextSearchResponse = { places?: PlaceResult[]; nextPageToken?: string }
  export interface PlacesClient { textSearch(req: TextSearchRequest): Promise<TextSearchResponse> }
  export type NormalizedPlace = { placeId: string; name: string; address: string | null; category: string | null; city: string | null; lat: number | null; lng: number | null; phoneRaw: string | null; website: string | null }
  ```
- Produces (`cities.ts`):
  - `parseGeonamesLine(line: string): { country: string; city: City } | null`
  - `buildCityIndex(lines: Iterable<string>, perCountry?: number): Record<string, City[]>` (default 200, urut populasi turun, nama unik per negara)
  - `autoRadius(population: number): number` (meter)
  - `loadCities(country: string, dir?: string): City[]` (urut populasi turun; `[]` bila file tidak ada)
  - `listCountries(dir?: string): { code: string; name: string }[]` (urut nama)

- [ ] **Step 1: Tulis `src/lib/places/types.ts`** (isi persis seperti blok Interfaces di atas)

```ts
export type City = { name: string; lat: number; lng: number; population: number }

export type PlaceResult = {
  id: string
  displayName?: { text: string }
  formattedAddress?: string
  addressComponents?: { longText: string; shortText: string; types: string[] }[]
  location?: { latitude: number; longitude: number }
  primaryTypeDisplayName?: { text: string }
  nationalPhoneNumber?: string
  internationalPhoneNumber?: string
  websiteUri?: string
  businessStatus?: string
}

export type TextSearchRequest = {
  textQuery: string
  regionCode: string
  languageCode: string
  pageSize: number
  pageToken?: string
  locationBias?: {
    circle: { center: { latitude: number; longitude: number }; radius: number }
  }
}

export type TextSearchResponse = { places?: PlaceResult[]; nextPageToken?: string }

export interface PlacesClient {
  textSearch(req: TextSearchRequest): Promise<TextSearchResponse>
}

export type NormalizedPlace = {
  placeId: string
  name: string
  address: string | null
  category: string | null
  city: string | null
  lat: number | null
  lng: number | null
  phoneRaw: string | null
  website: string | null
}
```

- [ ] **Step 2: Tulis failing test**

`tests/places/cities.test.ts`:
```ts
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  autoRadius,
  buildCityIndex,
  listCountries,
  loadCities,
  parseGeonamesLine,
} from '@/lib/places/cities'

// GeoNames columns: 0 id, 1 name, 2 asciiname, 3 alternatenames, 4 lat, 5 lng,
// 6 feature class, 7 feature code, 8 country, ... 14 population
function line(name: string, country: string, pop: number, lat = 1, lng = 2) {
  const cols = Array(19).fill('')
  cols[0] = '1'
  cols[1] = name
  cols[4] = String(lat)
  cols[5] = String(lng)
  cols[8] = country
  cols[14] = String(pop)
  return cols.join('\t')
}

describe('parseGeonamesLine', () => {
  it('parses name, coordinates, country and population', () => {
    expect(parseGeonamesLine(line('Dubai', 'AE', 3_000_000, 25.2, 55.3))).toEqual({
      country: 'AE',
      city: { name: 'Dubai', lat: 25.2, lng: 55.3, population: 3_000_000 },
    })
  })

  it('returns null for malformed lines', () => {
    expect(parseGeonamesLine('')).toBeNull()
    expect(parseGeonamesLine('a\tb\tc')).toBeNull()
  })
})

describe('buildCityIndex', () => {
  it('groups by country, sorts by population and keeps top N unique names', () => {
    const index = buildCityIndex(
      [
        line('Small', 'US', 20_000),
        line('Big', 'US', 9_000_000),
        line('Mid', 'US', 500_000),
        line('Big', 'US', 30_000),
        line('Dubai', 'AE', 3_000_000),
      ],
      2,
    )
    expect(index.US.map((c) => c.name)).toEqual(['Big', 'Mid'])
    expect(index.US[0].population).toBe(9_000_000)
    expect(index.AE.map((c) => c.name)).toEqual(['Dubai'])
  })
})

describe('autoRadius', () => {
  it('scales radius with population, capped at 50 km', () => {
    expect(autoRadius(50_000)).toBe(10_000)
    expect(autoRadius(500_000)).toBe(25_000)
    expect(autoRadius(8_000_000)).toBe(50_000)
  })
})

describe('loadCities / listCountries', () => {
  it('reads per-country JSON files from a directory', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cities-'))
    writeFileSync(
      path.join(dir, 'AE.json'),
      JSON.stringify([{ name: 'Dubai', lat: 25.2, lng: 55.3, population: 3_000_000 }]),
    )
    writeFileSync(path.join(dir, 'US.json'), JSON.stringify([]))
    expect(loadCities('ae', dir)[0].name).toBe('Dubai')
    expect(loadCities('ZZ', dir)).toEqual([])
    expect(listCountries(dir)).toEqual([
      { code: 'AE', name: 'United Arab Emirates' },
      { code: 'US', name: 'United States' },
    ])
  })
})
```

- [ ] **Step 3: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/places/cities.test.ts`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 4: Implementasi `src/lib/places/cities.ts`**

```ts
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import type { City } from './types'

const DEFAULT_DIR = () => path.join(process.cwd(), 'data', 'cities')

export function parseGeonamesLine(line: string): { country: string; city: City } | null {
  const cols = line.split('\t')
  if (cols.length < 15) return null
  const lat = Number(cols[4])
  const lng = Number(cols[5])
  const population = Number(cols[14])
  if (!cols[1] || !cols[8] || Number.isNaN(lat) || Number.isNaN(lng)) return null
  return {
    country: cols[8],
    city: { name: cols[1], lat, lng, population: Number.isNaN(population) ? 0 : population },
  }
}

export function buildCityIndex(lines: Iterable<string>, perCountry = 200): Record<string, City[]> {
  const byCountry: Record<string, City[]> = {}
  for (const line of lines) {
    const parsed = parseGeonamesLine(line)
    if (!parsed) continue
    ;(byCountry[parsed.country] ??= []).push(parsed.city)
  }
  const index: Record<string, City[]> = {}
  for (const [country, cities] of Object.entries(byCountry)) {
    const seen = new Set<string>()
    index[country] = cities
      .sort((a, b) => b.population - a.population)
      .filter((c) => (seen.has(c.name) ? false : (seen.add(c.name), true)))
      .slice(0, perCountry)
  }
  return index
}

export function autoRadius(population: number): number {
  if (population < 100_000) return 10_000
  if (population < 1_000_000) return 25_000
  return 50_000
}

const cache = new Map<string, City[]>()

export function loadCities(country: string, dir = DEFAULT_DIR()): City[] {
  const file = path.join(dir, `${country.toUpperCase()}.json`)
  const cached = cache.get(file)
  if (cached) return cached
  if (!existsSync(file)) return []
  const cities = (JSON.parse(readFileSync(file, 'utf8')) as City[]).sort(
    (a, b) => b.population - a.population,
  )
  cache.set(file, cities)
  return cities
}

export function listCountries(dir = DEFAULT_DIR()): { code: string; name: string }[] {
  if (!existsSync(dir)) return []
  const names = new Intl.DisplayNames(['en'], { type: 'region' })
  return readdirSync(dir)
    .filter((f) => /^[A-Z]{2}\.json$/.test(f))
    .map((f) => {
      const code = f.slice(0, 2)
      return { code, name: names.of(code) ?? code }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}
```

- [ ] **Step 5: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/places/cities.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 6: Tulis `scripts/build-cities.ts`**

```ts
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { buildCityIndex } from '../src/lib/places/cities'

async function main() {
  const input = process.argv[2]
  if (!input) {
    console.error('Usage: npm run cities -- <path/to/cities15000.txt>')
    process.exit(1)
  }
  const lines: string[] = []
  const rl = createInterface({ input: createReadStream(input, 'utf8'), crlfDelay: Infinity })
  for await (const line of rl) lines.push(line)

  const index = buildCityIndex(lines)
  const outDir = path.join(process.cwd(), 'data', 'cities')
  mkdirSync(outDir, { recursive: true })
  for (const [country, cities] of Object.entries(index)) {
    writeFileSync(path.join(outDir, `${country}.json`), JSON.stringify(cities))
  }
  console.log(`Wrote ${Object.keys(index).length} country files to ${outDir}`)
}

main()
```

- [ ] **Step 7: Commit**

```bash
git add src/lib/places/types.ts src/lib/places/cities.ts scripts/build-cities.ts tests/places/cities.test.ts
git commit -m "feat: add city index, auto radius and GeoNames builder

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Google Places Text Search client

**Files:**
- Create: `src/lib/places/client.ts`, `tests/places/client.test.ts`

**Interfaces:**
- Consumes: `PlacesClient`, `TextSearchRequest`, `TextSearchResponse` dari `src/lib/places/types.ts`.
- Produces:
  - `class PlacesApiError extends Error { status: number }`
  - `createPlacesClient(opts: { apiKey: string; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; retryDelaysMs?: number[] }): PlacesClient` — retry pada 429/5xx dengan jeda default `[1000, 4000]`.
  - `PLACES_FIELD_MASK: string`

- [ ] **Step 1: Tulis failing test**

`tests/places/client.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { createPlacesClient, PlacesApiError, PLACES_FIELD_MASK } from '@/lib/places/client'
import type { TextSearchRequest } from '@/lib/places/types'

function fakeFetch(responses: Array<{ status: number; body: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const r = responses.shift()
    if (!r) throw new Error('unexpected fetch')
    return new Response(JSON.stringify(r.body), { status: r.status })
  }) as unknown as typeof fetch
  return { fn, calls }
}

const req: TextSearchRequest = {
  textQuery: 'charcoal in Dubai',
  regionCode: 'AE',
  languageCode: 'id',
  pageSize: 20,
}
const noSleep = async () => {}

describe('createPlacesClient', () => {
  it('posts the request with key and field mask', async () => {
    const f = fakeFetch([{ status: 200, body: { places: [{ id: 'p1' }], nextPageToken: 't' } }])
    const client = createPlacesClient({ apiKey: 'KEY', fetch: f.fn, sleep: noSleep })
    const res = await client.textSearch(req)
    expect(res).toEqual({ places: [{ id: 'p1' }], nextPageToken: 't' })
    expect(f.calls[0].url).toBe('https://places.googleapis.com/v1/places:searchText')
    const headers = f.calls[0].init.headers as Record<string, string>
    expect(headers['X-Goog-Api-Key']).toBe('KEY')
    expect(headers['X-Goog-FieldMask']).toBe(PLACES_FIELD_MASK)
    expect(JSON.parse(f.calls[0].init.body as string)).toEqual(req)
  })

  it('retries on 429 and 5xx', async () => {
    const f = fakeFetch([
      { status: 429, body: {} },
      { status: 503, body: {} },
      { status: 200, body: { places: [] } },
    ])
    const client = createPlacesClient({ apiKey: 'KEY', fetch: f.fn, sleep: noSleep })
    await expect(client.textSearch(req)).resolves.toEqual({ places: [] })
    expect(f.calls).toHaveLength(3)
  })

  it('throws immediately on 400', async () => {
    const f = fakeFetch([{ status: 400, body: { error: 'bad' } }])
    const client = createPlacesClient({ apiKey: 'KEY', fetch: f.fn, sleep: noSleep })
    await expect(client.textSearch(req)).rejects.toBeInstanceOf(PlacesApiError)
    expect(f.calls).toHaveLength(1)
  })

  it('gives up after the retry budget', async () => {
    const f = fakeFetch([
      { status: 500, body: {} },
      { status: 500, body: {} },
      { status: 500, body: {} },
    ])
    const client = createPlacesClient({ apiKey: 'KEY', fetch: f.fn, sleep: noSleep })
    await expect(client.textSearch(req)).rejects.toMatchObject({ status: 500 })
    expect(f.calls).toHaveLength(3)
  })
})
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/places/client.test.ts`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 3: Implementasi `src/lib/places/client.ts`**

```ts
import type { PlacesClient, TextSearchRequest, TextSearchResponse } from './types'

const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText'

export const PLACES_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.addressComponents',
  'places.location',
  'places.primaryTypeDisplayName',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.businessStatus',
  'nextPageToken',
].join(',')

export class PlacesApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(`Places API ${status}: ${message}`)
    this.name = 'PlacesApiError'
  }
}

type Options = {
  apiKey: string
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  retryDelaysMs?: number[]
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export function createPlacesClient({
  apiKey,
  fetch: fetchImpl = globalThis.fetch,
  sleep = defaultSleep,
  retryDelaysMs = [1000, 4000],
}: Options): PlacesClient {
  return {
    async textSearch(req: TextSearchRequest): Promise<TextSearchResponse> {
      for (let attempt = 0; ; attempt++) {
        const res = await fetchImpl(ENDPOINT, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': PLACES_FIELD_MASK,
          },
          body: JSON.stringify(req),
        })
        if (res.ok) return (await res.json()) as TextSearchResponse
        const retryable = res.status === 429 || res.status >= 500
        if (!retryable || attempt >= retryDelaysMs.length) {
          throw new PlacesApiError(res.status, await res.text())
        }
        await sleep(retryDelaysMs[attempt])
      }
    },
  }
}
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/places/client.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/places/client.ts tests/places/client.test.ts
git commit -m "feat: add Google Places Text Search client with retry

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Algoritma sapu kota (sweep)

**Files:**
- Create: `src/lib/places/sweep.ts`, `tests/places/sweep.test.ts`

**Interfaces:**
- Consumes: `City`, `PlaceResult`, `PlacesClient`, `NormalizedPlace` (`types.ts`); `autoRadius` (`cities.ts`).
- Produces:
  ```ts
  export type SweepInput = { keyword: string; country: string; city?: City; radiusM?: number | null; max: number; cursor: number; existingIds: Set<string> }
  export type SweepDeps = { places: PlacesClient; cities: City[]; save: (places: NormalizedPlace[]) => void; checkpoint: (cursor: number, count: number) => void }
  export function normalizePlace(p: PlaceResult, target: City): NormalizedPlace
  export async function sweepSearch(input: SweepInput, deps: SweepDeps): Promise<{ count: number }>
  ```
  `cursor` = indeks kota berikutnya yang akan diproses. `count` = total id unik (termasuk `existingIds`).

- [ ] **Step 1: Tulis failing test**

`tests/places/sweep.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { normalizePlace, sweepSearch, type SweepInput } from '@/lib/places/sweep'
import type {
  City,
  NormalizedPlace,
  PlaceResult,
  TextSearchRequest,
  TextSearchResponse,
} from '@/lib/places/types'

const NY: City = { name: 'New York', lat: 40.7, lng: -74, population: 8_000_000 }
const LA: City = { name: 'Los Angeles', lat: 34, lng: -118, population: 4_000_000 }
const CHI: City = { name: 'Chicago', lat: 41.8, lng: -87.6, population: 500_000 }
const CITIES = [NY, LA, CHI]

const place = (id: string, extra: Partial<PlaceResult> = {}): PlaceResult => ({
  id,
  displayName: { text: `Biz ${id}` },
  businessStatus: 'OPERATIONAL',
  internationalPhoneNumber: '+1 650-253-0000',
  ...extra,
})

function setup(pages: Record<string, TextSearchResponse>) {
  const calls: TextSearchRequest[] = []
  const saved: NormalizedPlace[] = []
  const checkpoints: Array<[number, number]> = []
  const deps = {
    places: {
      async textSearch(req: TextSearchRequest) {
        calls.push(req)
        return pages[`${req.textQuery}|${req.pageToken ?? ''}`] ?? { places: [] }
      },
    },
    cities: CITIES,
    save: (p: NormalizedPlace[]) => saved.push(...p),
    checkpoint: (cursor: number, count: number) => checkpoints.push([cursor, count]),
  }
  return { calls, saved, checkpoints, deps }
}

const base: SweepInput = { keyword: 'charcoal', country: 'US', max: 100, cursor: 0, existingIds: new Set() }

describe('sweepSearch', () => {
  it('sweeps cities by population and stops at max', async () => {
    const t = setup({
      'charcoal in New York|': { places: [place('a'), place('b'), place('c')] },
      'charcoal in Los Angeles|': { places: [place('c'), place('d'), place('e')] },
    })
    const res = await sweepSearch({ ...base, max: 4 }, t.deps)
    expect(res.count).toBe(4)
    expect(t.saved.map((p) => p.placeId)).toEqual(['a', 'b', 'c', 'd'])
    expect(t.calls.map((c) => c.textQuery)).toEqual(['charcoal in New York', 'charcoal in Los Angeles'])
  })

  it('follows nextPageToken up to 3 pages per city', async () => {
    const t = setup({
      'charcoal in New York|': { places: [place('a')], nextPageToken: 't1' },
      'charcoal in New York|t1': { places: [place('b')], nextPageToken: 't2' },
      'charcoal in New York|t2': { places: [place('c')], nextPageToken: 't3' },
    })
    await sweepSearch(base, t.deps)
    const nyCalls = t.calls.filter((c) => c.textQuery === 'charcoal in New York')
    expect(nyCalls.map((c) => c.pageToken)).toEqual([undefined, 't1', 't2'])
    expect(t.calls).toHaveLength(5)
  })

  it('builds requests with auto radius, region and language', async () => {
    const t = setup({})
    await sweepSearch(base, t.deps)
    expect(t.calls[0]).toEqual({
      textQuery: 'charcoal in New York',
      regionCode: 'US',
      languageCode: 'id',
      pageSize: 20,
      locationBias: { circle: { center: { latitude: 40.7, longitude: -74 }, radius: 50_000 } },
    })
    expect(t.calls[2].locationBias?.circle.radius).toBe(25_000)
  })

  it('searches only the chosen city with a radius override', async () => {
    const t = setup({})
    await sweepSearch({ ...base, city: CHI, radiusM: 5_000 }, t.deps)
    expect(t.calls).toHaveLength(1)
    expect(t.calls[0].textQuery).toBe('charcoal in Chicago')
    expect(t.calls[0].locationBias?.circle.radius).toBe(5_000)
  })

  it('skips businesses that are not operational', async () => {
    const t = setup({
      'charcoal in New York|': {
        places: [place('a', { businessStatus: 'CLOSED_PERMANENTLY' }), place('b')],
      },
    })
    await sweepSearch(base, t.deps)
    expect(t.saved.map((p) => p.placeId)).toEqual(['b'])
  })

  it('resumes from cursor and skips existing ids', async () => {
    const t = setup({
      'charcoal in Los Angeles|': { places: [place('a'), place('x')] },
    })
    const res = await sweepSearch({ ...base, cursor: 1, existingIds: new Set(['a']) }, t.deps)
    expect(t.calls[0].textQuery).toBe('charcoal in Los Angeles')
    expect(t.saved.map((p) => p.placeId)).toEqual(['x'])
    expect(res.count).toBe(2)
  })

  it('checkpoints after each completed city', async () => {
    const t = setup({ 'charcoal in New York|': { places: [place('a')] } })
    await sweepSearch(base, t.deps)
    expect(t.checkpoints).toEqual([
      [1, 1],
      [2, 1],
      [3, 1],
    ])
  })

  it('does nothing when existing ids already reach max', async () => {
    const t = setup({})
    const res = await sweepSearch({ ...base, max: 1, existingIds: new Set(['a']) }, t.deps)
    expect(res.count).toBe(1)
    expect(t.calls).toHaveLength(0)
  })
})

describe('normalizePlace', () => {
  it('maps fields and takes city from locality', () => {
    const p = normalizePlace(
      place('a', {
        formattedAddress: '1 Main St',
        primaryTypeDisplayName: { text: 'Pemasok batu bara' },
        location: { latitude: 1, longitude: 2 },
        websiteUri: 'https://a.test',
        addressComponents: [{ longText: 'Brooklyn', shortText: 'Brooklyn', types: ['locality', 'political'] }],
      }),
      NY,
    )
    expect(p).toEqual({
      placeId: 'a',
      name: 'Biz a',
      address: '1 Main St',
      category: 'Pemasok batu bara',
      city: 'Brooklyn',
      lat: 1,
      lng: 2,
      phoneRaw: '+1 650-253-0000',
      website: 'https://a.test',
    })
  })

  it('falls back to the sweep target city and national phone', () => {
    const p = normalizePlace(
      { id: 'b', nationalPhoneNumber: '(650) 253-0000' },
      NY,
    )
    expect(p.city).toBe('New York')
    expect(p.name).toBe('')
    expect(p.phoneRaw).toBe('(650) 253-0000')
  })
})
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/places/sweep.test.ts`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 3: Implementasi `src/lib/places/sweep.ts`**

```ts
import { autoRadius } from './cities'
import type { City, NormalizedPlace, PlaceResult, PlacesClient } from './types'

const MAX_PAGES = 3

export type SweepInput = {
  keyword: string
  country: string
  city?: City
  radiusM?: number | null
  max: number
  cursor: number
  existingIds: Set<string>
}

export type SweepDeps = {
  places: PlacesClient
  cities: City[]
  save: (places: NormalizedPlace[]) => void
  checkpoint: (cursor: number, count: number) => void
}

export function normalizePlace(p: PlaceResult, target: City): NormalizedPlace {
  const locality = p.addressComponents?.find((c) => c.types.includes('locality'))
  return {
    placeId: p.id,
    name: p.displayName?.text ?? '',
    address: p.formattedAddress ?? null,
    category: p.primaryTypeDisplayName?.text ?? null,
    city: locality?.longText ?? target.name,
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    phoneRaw: p.internationalPhoneNumber ?? p.nationalPhoneNumber ?? null,
    website: p.websiteUri ?? null,
  }
}

export async function sweepSearch(input: SweepInput, deps: SweepDeps): Promise<{ count: number }> {
  const targets = input.city ? [input.city] : deps.cities
  const seen = new Set(input.existingIds)
  if (seen.size >= input.max) return { count: seen.size }

  for (let i = input.cursor; i < targets.length; i++) {
    const target = targets[i]
    const radius = input.radiusM ?? autoRadius(target.population)
    let pageToken: string | undefined

    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await deps.places.textSearch({
        textQuery: `${input.keyword} in ${target.name}`,
        regionCode: input.country,
        languageCode: 'id',
        pageSize: 20,
        ...(pageToken ? { pageToken } : {}),
        locationBias: {
          circle: { center: { latitude: target.lat, longitude: target.lng }, radius },
        },
      })

      const fresh: NormalizedPlace[] = []
      for (const p of res.places ?? []) {
        if (seen.size >= input.max) break
        if (seen.has(p.id)) continue
        if (p.businessStatus && p.businessStatus !== 'OPERATIONAL') continue
        seen.add(p.id)
        fresh.push(normalizePlace(p, target))
      }
      if (fresh.length > 0) deps.save(fresh)

      if (seen.size >= input.max) {
        deps.checkpoint(i, seen.size)
        return { count: seen.size }
      }
      if (!res.nextPageToken) break
      pageToken = res.nextPageToken
    }

    deps.checkpoint(i + 1, seen.size)
  }

  return { count: seen.size }
}
```

Catatan: test "builds requests" mengharapkan objek request tanpa key `pageToken` di halaman pertama. Spread `...(pageToken ? { pageToken } : {})` memenuhi ini.

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/places/sweep.test.ts`
Expected: PASS (10 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/places/sweep.ts tests/places/sweep.test.ts
git commit -m "feat: add resumable city sweep search with dedupe

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Validasi input & job pencarian

**Files:**
- Create: `src/lib/searches/input.ts`, `src/lib/searches/run.ts`, `tests/searches/input.test.ts`, `tests/searches/run.test.ts`

**Interfaces:**
- Consumes: `Db` (`db/client.ts`); `searches`, `searchResults`, `Search`, `SearchResult` (`db/schema.ts`); `City`, `PlacesClient` (`places/types.ts`); `sweepSearch` (`places/sweep.ts`).
- Produces (`input.ts`):
  - `MAX_RESULT_OPTIONS = [20, 60, 100, 250, 500] as const`, `RADIUS_KM_OPTIONS = [5, 10, 25, 50] as const`
  - `type CreateSearchInput = { keyword: string; country: string; city: string | null; radiusM: number | null; maxResults: number }`
  - `parseSearchInput(raw: unknown, loadCities: (country: string) => City[]): { ok: true; value: CreateSearchInput } | { ok: false; error: string }`
- Produces (`run.ts`):
  - `createSearch(db: Db, input: CreateSearchInput): number`
  - `claimNextSearch(db: Db): number | null` — mengambil job `queued`/`running` paling lama, set `running`.
  - `runSearchJob(db: Db, id: number, deps: { places: PlacesClient; loadCities: (country: string) => City[] }): Promise<void>`
  - `getSearchWithResults(db: Db, id: number): { search: Search; results: SearchResult[] } | null`

- [ ] **Step 1: Tulis failing test untuk input**

`tests/searches/input.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { parseSearchInput } from '@/lib/searches/input'
import type { City } from '@/lib/places/types'

const cities = (country: string): City[] =>
  country === 'US' ? [{ name: 'Chicago', lat: 41.8, lng: -87.6, population: 2_700_000 }] : []

describe('parseSearchInput', () => {
  it('accepts a country-wide search', () => {
    expect(parseSearchInput({ keyword: ' charcoal ', country: 'us', maxResults: 500 }, cities)).toEqual({
      ok: true,
      value: { keyword: 'charcoal', country: 'US', city: null, radiusM: null, maxResults: 500 },
    })
  })

  it('accepts a city with a manual radius in km', () => {
    const res = parseSearchInput(
      { keyword: 'charcoal', country: 'US', city: 'Chicago', radiusKm: 10, maxResults: 60 },
      cities,
    )
    expect(res).toEqual({
      ok: true,
      value: { keyword: 'charcoal', country: 'US', city: 'Chicago', radiusM: 10_000, maxResults: 60 },
    })
  })

  it('rejects unknown cities, radius without city and bad options', () => {
    expect(parseSearchInput({ keyword: 'k', country: 'US', city: 'Nowhere', maxResults: 20 }, cities).ok).toBe(false)
    expect(parseSearchInput({ keyword: 'k', country: 'US', radiusKm: 10, maxResults: 20 }, cities).ok).toBe(false)
    expect(parseSearchInput({ keyword: 'k', country: 'US', maxResults: 30 }, cities).ok).toBe(false)
    expect(parseSearchInput({ keyword: '', country: 'US', maxResults: 20 }, cities).ok).toBe(false)
    expect(parseSearchInput(null, cities).ok).toBe(false)
  })
})
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/searches/input.test.ts`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 3: Implementasi `src/lib/searches/input.ts`**

```ts
import { z } from 'zod'
import type { City } from '@/lib/places/types'

export const MAX_RESULT_OPTIONS = [20, 60, 100, 250, 500] as const
export const RADIUS_KM_OPTIONS = [5, 10, 25, 50] as const

export type CreateSearchInput = {
  keyword: string
  country: string
  city: string | null
  radiusM: number | null
  maxResults: number
}

const schema = z.object({
  keyword: z.string().trim().min(1, 'Kata kunci wajib diisi').max(100),
  country: z
    .string()
    .length(2)
    .transform((s) => s.toUpperCase()),
  city: z.string().trim().min(1).nullish(),
  radiusKm: z
    .union([z.literal(5), z.literal(10), z.literal(25), z.literal(50)])
    .nullish(),
  maxResults: z.union([
    z.literal(20),
    z.literal(60),
    z.literal(100),
    z.literal(250),
    z.literal(500),
  ]),
})

export function parseSearchInput(
  raw: unknown,
  loadCities: (country: string) => City[],
): { ok: true; value: CreateSearchInput } | { ok: false; error: string } {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Input tidak valid' }
  }
  const { keyword, country, city, radiusKm, maxResults } = parsed.data
  if (radiusKm && !city) return { ok: false, error: 'Radius manual hanya untuk kota tertentu' }
  if (city && !loadCities(country).some((c) => c.name === city)) {
    return { ok: false, error: `Kota "${city}" tidak dikenal untuk ${country}` }
  }
  return {
    ok: true,
    value: {
      keyword,
      country,
      city: city ?? null,
      radiusM: radiusKm ? radiusKm * 1000 : null,
      maxResults,
    },
  }
}
```

- [ ] **Step 4: Jalankan test input, pastikan lulus**

Run: `npx vitest run tests/searches/input.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Tulis failing test untuk job pencarian**

`tests/searches/run.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import {
  claimNextSearch,
  createSearch,
  getSearchWithResults,
  runSearchJob,
} from '@/lib/searches/run'
import type { City, PlacesClient, TextSearchRequest } from '@/lib/places/types'
import { testDb } from '../helpers/db'

const CITIES: City[] = [
  { name: 'Dubai', lat: 25.2, lng: 55.3, population: 3_000_000 },
  { name: 'Abu Dhabi', lat: 24.4, lng: 54.4, population: 1_500_000 },
]
const loadCities = () => CITIES

function places(map: Record<string, string[]>): PlacesClient & { calls: TextSearchRequest[] } {
  const calls: TextSearchRequest[] = []
  return {
    calls,
    async textSearch(req) {
      calls.push(req)
      return {
        places: (map[req.textQuery] ?? []).map((id) => ({
          id,
          displayName: { text: `Biz ${id}` },
          internationalPhoneNumber: '+971 50 123 4567',
        })),
      }
    },
  }
}

const input = { keyword: 'charcoal', country: 'AE', city: null, radiusM: null, maxResults: 20 }

describe('search jobs', () => {
  it('claims queued searches oldest first and marks them running', () => {
    const db = testDb()
    const a = createSearch(db, input)
    const b = createSearch(db, input)
    expect(claimNextSearch(db)).toBe(a)
    expect(getSearchWithResults(db, a)?.search.status).toBe('running')
    // a is still running (e.g. worker crashed) so it is claimed again before b
    expect(claimNextSearch(db)).toBe(a)
    expect(b).toBeGreaterThan(a)
  })

  it('returns null when nothing is queued', () => {
    expect(claimNextSearch(testDb())).toBeNull()
  })

  it('runs a sweep, stores results and marks the search done', async () => {
    const db = testDb()
    const id = createSearch(db, input)
    const p = places({ 'charcoal in Dubai': ['a', 'b'], 'charcoal in Abu Dhabi': ['b', 'c'] })
    await runSearchJob(db, id, { places: p, loadCities })
    const res = getSearchWithResults(db, id)!
    expect(res.search.status).toBe('done')
    expect(res.search.resultCount).toBe(3)
    expect(res.search.cursor).toBe(2)
    expect(res.results.map((r) => r.placeId)).toEqual(['a', 'b', 'c'])
    expect(res.results[0]).toMatchObject({ name: 'Biz a', city: 'Dubai', phoneRaw: '+971 50 123 4567' })
  })

  it('searches only the chosen city', async () => {
    const db = testDb()
    const id = createSearch(db, { ...input, city: 'Abu Dhabi', radiusM: 5000 })
    const p = places({ 'charcoal in Abu Dhabi': ['c'] })
    await runSearchJob(db, id, { places: p, loadCities })
    expect(p.calls.map((c) => c.textQuery)).toEqual(['charcoal in Abu Dhabi'])
    expect(p.calls[0].locationBias?.circle.radius).toBe(5000)
  })

  it('marks the search failed with the error message', async () => {
    const db = testDb()
    const id = createSearch(db, input)
    const failing: PlacesClient = {
      async textSearch() {
        throw new Error('quota exceeded')
      },
    }
    await runSearchJob(db, id, { places: failing, loadCities })
    const s = getSearchWithResults(db, id)!.search
    expect(s.status).toBe('failed')
    expect(s.error).toBe('quota exceeded')
  })
})
```

- [ ] **Step 6: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/searches/run.test.ts`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 7: Implementasi `src/lib/searches/run.ts`**

```ts
import { asc, eq, inArray } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { searchResults, searches, type Search, type SearchResult } from '@/lib/db/schema'
import { sweepSearch } from '@/lib/places/sweep'
import type { City, PlacesClient } from '@/lib/places/types'
import type { CreateSearchInput } from './input'

export function createSearch(db: Db, input: CreateSearchInput): number {
  return db
    .insert(searches)
    .values({
      keyword: input.keyword,
      country: input.country,
      city: input.city,
      radiusM: input.radiusM,
      maxResults: input.maxResults,
    })
    .returning({ id: searches.id })
    .get().id
}

export function claimNextSearch(db: Db): number | null {
  const next = db
    .select({ id: searches.id })
    .from(searches)
    .where(inArray(searches.status, ['queued', 'running']))
    .orderBy(asc(searches.id))
    .get()
  if (!next) return null
  db.update(searches).set({ status: 'running' }).where(eq(searches.id, next.id)).run()
  return next.id
}

export async function runSearchJob(
  db: Db,
  id: number,
  deps: { places: PlacesClient; loadCities: (country: string) => City[] },
): Promise<void> {
  const search = db.select().from(searches).where(eq(searches.id, id)).get()
  if (!search) return

  try {
    const cities = deps.loadCities(search.country)
    const city = search.city ? cities.find((c) => c.name === search.city) : undefined
    if (search.city && !city) throw new Error(`Kota "${search.city}" tidak ditemukan`)

    const existingIds = new Set(
      db
        .select({ placeId: searchResults.placeId })
        .from(searchResults)
        .where(eq(searchResults.searchId, id))
        .all()
        .map((r) => r.placeId),
    )

    const { count } = await sweepSearch(
      {
        keyword: search.keyword,
        country: search.country,
        city,
        radiusM: search.radiusM,
        max: search.maxResults,
        cursor: search.cursor,
        existingIds,
      },
      {
        places: deps.places,
        cities,
        save: (found) => {
          db.insert(searchResults)
            .values(found.map((p) => ({ searchId: id, ...p })))
            .onConflictDoNothing()
            .run()
        },
        checkpoint: (cursor, resultCount) => {
          db.update(searches).set({ cursor, resultCount }).where(eq(searches.id, id)).run()
        },
      },
    )

    db.update(searches)
      .set({ status: 'done', resultCount: count, error: null })
      .where(eq(searches.id, id))
      .run()
  } catch (err) {
    db.update(searches)
      .set({ status: 'failed', error: err instanceof Error ? err.message : String(err) })
      .where(eq(searches.id, id))
      .run()
  }
}

export function getSearchWithResults(
  db: Db,
  id: number,
): { search: Search; results: SearchResult[] } | null {
  const search = db.select().from(searches).where(eq(searches.id, id)).get()
  if (!search) return null
  const results = db
    .select()
    .from(searchResults)
    .where(eq(searchResults.searchId, id))
    .orderBy(asc(searchResults.id))
    .all()
  return { search, results }
}
```

- [ ] **Step 8: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/searches`
Expected: PASS (8 tests).

- [ ] **Step 9: Commit**

```bash
git add src/lib/searches tests/searches
git commit -m "feat: add search input validation and resumable search jobs

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Menyimpan lead

**Files:**
- Create: `src/lib/leads/repo.ts`, `tests/leads/repo.test.ts`

**Interfaces:**
- Consumes: `Db`; `leads`, `searchResults`, `searches`, `Lead`; `normalizePhone`.
- Produces:
  - `saveLeads(db: Db, searchId: number, placeIds: string[]): { saved: number }` — upsert berdasarkan `place_id` (lead yang sudah ada tidak diubah), menghitung `phoneE164`, `phoneType`, `waStatus`, `timezone`.
  - `listLeads(db: Db): Lead[]` — terbaru dulu.

- [ ] **Step 1: Tulis failing test**

`tests/leads/repo.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { searchResults } from '@/lib/db/schema'
import { listLeads, saveLeads } from '@/lib/leads/repo'
import { createSearch } from '@/lib/searches/run'
import { testDb } from '../helpers/db'

function seed() {
  const db = testDb()
  const searchId = createSearch(db, {
    keyword: 'charcoal',
    country: 'US',
    city: null,
    radiusM: null,
    maxResults: 20,
  })
  db.insert(searchResults)
    .values([
      { searchId, placeId: 'mobile', name: 'Mobile Co', city: 'Mountain View', lat: 37.42, lng: -122.08, phoneRaw: '+1 650-253-0000' },
      { searchId, placeId: 'nophone', name: 'No Phone Co', lat: 40.7, lng: -74, phoneRaw: null },
      { searchId, placeId: 'landline', name: 'Dubai Landline', lat: 25.2, lng: 55.3, phoneRaw: '+971 4 234 5678' },
      { searchId, placeId: 'unselected', name: 'Skip Me', phoneRaw: '+1 650-253-0000' },
    ])
    .run()
  return { db, searchId }
}

describe('saveLeads', () => {
  it('saves only selected results with normalized phone, status and timezone', () => {
    const { db, searchId } = seed()
    expect(saveLeads(db, searchId, ['mobile', 'nophone', 'landline'])).toEqual({ saved: 3 })
    const rows = listLeads(db)
    const byPlace = Object.fromEntries(rows.map((r) => [r.placeId, r]))
    expect(Object.keys(byPlace).sort()).toEqual(['landline', 'mobile', 'nophone'])
    expect(byPlace.mobile).toMatchObject({
      name: 'Mobile Co',
      country: 'US',
      phoneE164: '+16502530000',
      phoneType: 'fixed_line_or_mobile',
      waStatus: 'new',
      timezone: 'America/Los_Angeles',
      sourceSearchId: searchId,
    })
    expect(byPlace.nophone).toMatchObject({ phoneE164: null, waStatus: 'no_phone' })
    expect(byPlace.landline).toMatchObject({ phoneType: 'fixed_line', waStatus: 'skipped_landline' })
  })

  it('does not duplicate leads saved twice', () => {
    const { db, searchId } = seed()
    saveLeads(db, searchId, ['mobile'])
    expect(saveLeads(db, searchId, ['mobile'])).toEqual({ saved: 0 })
    expect(listLeads(db)).toHaveLength(1)
  })

  it('returns zero for an unknown search', () => {
    const { db } = seed()
    expect(saveLeads(db, 999, ['mobile'])).toEqual({ saved: 0 })
  })
})
```

Catatan: lead `landline` dari pencarian `US` tetapi nomornya internasional `+971`, sehingga libphonenumber tetap mem-parsing sebagai nomor UAE. `normalizePhone` memakai negara pencarian hanya untuk nomor nasional.

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/leads`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 3: Implementasi `src/lib/leads/repo.ts`**

```ts
import tzlookup from '@photostructure/tz-lookup'
import { and, desc, eq, inArray } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { leads, searchResults, searches, type Lead } from '@/lib/db/schema'
import { normalizePhone } from '@/lib/phone/normalize'

function timezoneFor(lat: number | null, lng: number | null): string | null {
  if (lat === null || lng === null) return null
  try {
    return tzlookup(lat, lng)
  } catch {
    return null
  }
}

export function saveLeads(db: Db, searchId: number, placeIds: string[]): { saved: number } {
  const search = db.select().from(searches).where(eq(searches.id, searchId)).get()
  if (!search || placeIds.length === 0) return { saved: 0 }

  const rows = db
    .select()
    .from(searchResults)
    .where(and(eq(searchResults.searchId, searchId), inArray(searchResults.placeId, placeIds)))
    .all()

  let saved = 0
  for (const r of rows) {
    const phone = normalizePhone(r.phoneRaw, search.country)
    const waStatus = !phone.e164
      ? 'no_phone'
      : phone.type === 'fixed_line'
        ? 'skipped_landline'
        : 'new'
    const result = db
      .insert(leads)
      .values({
        placeId: r.placeId,
        name: r.name,
        address: r.address,
        category: r.category,
        city: r.city,
        country: search.country,
        lat: r.lat,
        lng: r.lng,
        timezone: timezoneFor(r.lat, r.lng),
        phoneE164: phone.e164,
        phoneType: phone.type,
        website: r.website,
        waStatus,
        sourceSearchId: searchId,
      })
      .onConflictDoNothing({ target: leads.placeId })
      .run()
    saved += result.changes
  }
  return { saved }
}

export function listLeads(db: Db): Lead[] {
  return db.select().from(leads).orderBy(desc(leads.id)).all()
}
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/leads`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/leads tests/leads
git commit -m "feat: save selected search results as leads

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Worker

**Files:**
- Create: `src/worker/tick.ts`, `scripts/worker.ts`, `tests/worker/tick.test.ts`

**Interfaces:**
- Consumes: `claimNextSearch`, `runSearchJob` (`searches/run.ts`); `createPlacesClient`; `loadCities`; `getDb`; `requireEnv`.
- Produces:
  - `type WorkerContext = { db: Db; places: PlacesClient; loadCities: (country: string) => City[] }`
  - `tick(ctx: WorkerContext): Promise<void>` — satu putaran. Plan 2 akan memperluas `WorkerContext` dan `tick`.

- [ ] **Step 1: Tulis failing test**

`tests/worker/tick.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { createSearch, getSearchWithResults } from '@/lib/searches/run'
import { tick } from '@/worker/tick'
import { testDb } from '../helpers/db'

describe('worker tick', () => {
  it('processes the next queued search', async () => {
    const db = testDb()
    const id = createSearch(db, {
      keyword: 'charcoal',
      country: 'AE',
      city: null,
      radiusM: null,
      maxResults: 20,
    })
    await tick({
      db,
      loadCities: () => [{ name: 'Dubai', lat: 25.2, lng: 55.3, population: 3_000_000 }],
      places: {
        async textSearch() {
          return { places: [{ id: 'a', displayName: { text: 'A' } }] }
        },
      },
    })
    const res = getSearchWithResults(db, id)!
    expect(res.search.status).toBe('done')
    expect(res.results).toHaveLength(1)
  })

  it('does nothing when there is no work', async () => {
    const db = testDb()
    await expect(
      tick({ db, loadCities: () => [], places: { textSearch: async () => ({}) } }),
    ).resolves.toBeUndefined()
  })
})
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/worker`
Expected: FAIL — module tidak ditemukan.

- [ ] **Step 3: Implementasi `src/worker/tick.ts`**

```ts
import type { Db } from '@/lib/db/client'
import type { City, PlacesClient } from '@/lib/places/types'
import { claimNextSearch, runSearchJob } from '@/lib/searches/run'

export type WorkerContext = {
  db: Db
  places: PlacesClient
  loadCities: (country: string) => City[]
}

export async function tick(ctx: WorkerContext): Promise<void> {
  const searchId = claimNextSearch(ctx.db)
  if (searchId !== null) await runSearchJob(ctx.db, searchId, ctx)
}
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/worker`
Expected: PASS (2 tests).

- [ ] **Step 5: Tulis `scripts/worker.ts`**

```ts
import { getDb } from '@/lib/db/client'
import { requireEnv } from '@/lib/env'
import { loadCities } from '@/lib/places/cities'
import { createPlacesClient } from '@/lib/places/client'
import { tick, type WorkerContext } from '@/worker/tick'

const INTERVAL_MS = 5000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const ctx: WorkerContext = {
    db: getDb(),
    places: createPlacesClient({ apiKey: requireEnv('GOOGLE_PLACES_API_KEY') }),
    loadCities: (country) => loadCities(country),
  }

  let stopping = false
  process.on('SIGINT', () => {
    stopping = true
    console.log('Stopping worker after current tick...')
  })

  console.log('LeadMap-AI worker started')
  while (!stopping) {
    try {
      await tick(ctx)
    } catch (err) {
      console.error('Worker tick failed:', err)
    }
    await sleep(INTERVAL_MS)
  }
}

main()
```

- [ ] **Step 6: Smoke test worker**

Run: `GOOGLE_PLACES_API_KEY=dummy timeout 8 npm run worker; echo "exit $?"`
Expected: mencetak `LeadMap-AI worker started`, tanpa error, berhenti karena `timeout` (exit 124). File `data/leadmap.db` terbentuk.

- [ ] **Step 7: Commit**

```bash
git add src/worker scripts/worker.ts tests/worker
git commit -m "feat: add background worker that runs search jobs

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: API routes

**Files:**
- Create: `src/app/api/countries/route.ts`, `src/app/api/cities/route.ts`, `src/app/api/searches/route.ts`, `src/app/api/searches/[id]/route.ts`, `src/app/api/leads/route.ts`

**Interfaces:**
- Consumes: `getDb`, `listCountries`, `loadCities`, `parseSearchInput`, `createSearch`, `getSearchWithResults`, `saveLeads`, `listLeads`.
- Produces (HTTP):
  - `GET /api/countries` → `{ code, name }[]`
  - `GET /api/cities?country=US` → `string[]` (nama kota, urut populasi)
  - `POST /api/searches` body `{ keyword, country, city?, radiusKm?, maxResults }` → `201 { id }` | `400 { error }`
  - `GET /api/searches/:id` → `{ search, results }` | `404`
  - `GET /api/leads` → `Lead[]`
  - `POST /api/leads` body `{ searchId: number, placeIds: string[] }` → `{ saved }` | `400`

Route handler dibuat tipis; logikanya sudah dites di Task 4–8. Verifikasinya lewat typecheck dan curl.

- [ ] **Step 1: Tulis route negara & kota**

`src/app/api/countries/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { listCountries } from '@/lib/places/cities'

export function GET() {
  return NextResponse.json(listCountries())
}
```

`src/app/api/cities/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { loadCities } from '@/lib/places/cities'

export function GET(req: Request) {
  const country = new URL(req.url).searchParams.get('country') ?? ''
  if (!/^[A-Za-z]{2}$/.test(country)) return NextResponse.json([])
  return NextResponse.json(loadCities(country).map((c) => c.name))
}
```

- [ ] **Step 2: Tulis route pencarian**

`src/app/api/searches/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { loadCities } from '@/lib/places/cities'
import { parseSearchInput } from '@/lib/searches/input'
import { createSearch } from '@/lib/searches/run'

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const parsed = parseSearchInput(body, (country) => loadCities(country))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const id = createSearch(getDb(), parsed.value)
  return NextResponse.json({ id }, { status: 201 })
}
```

`src/app/api/searches/[id]/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { getSearchWithResults } from '@/lib/searches/run'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const data = getSearchWithResults(getDb(), Number(id))
  if (!data) return NextResponse.json({ error: 'Pencarian tidak ditemukan' }, { status: 404 })
  return NextResponse.json(data)
}
```

- [ ] **Step 3: Tulis route lead**

`src/app/api/leads/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/lib/db/client'
import { listLeads, saveLeads } from '@/lib/leads/repo'

const saveSchema = z.object({
  searchId: z.number().int().positive(),
  placeIds: z.array(z.string().min(1)).min(1).max(500),
})

export function GET() {
  return NextResponse.json(listLeads(getDb()))
}

export async function POST(req: Request) {
  const parsed = saveSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Pilih minimal satu lead' }, { status: 400 })
  }
  return NextResponse.json(saveLeads(getDb(), parsed.data.searchId, parsed.data.placeIds))
}
```

- [ ] **Step 4: Typecheck & cek manual dengan curl**

Run: `npm run typecheck`
Expected: tanpa error.

Jalankan `npm run dev` di background, lalu:

Run: `curl -s -X POST localhost:3000/api/searches -H 'content-type: application/json' -d '{"keyword":"","country":"US","maxResults":20}'`
Expected: `{"error":"Kata kunci wajib diisi"}`

Run: `curl -s -X POST localhost:3000/api/searches -H 'content-type: application/json' -d '{"keyword":"charcoal","country":"US","maxResults":20}'`
Expected: `{"id":1}` (atau id berikutnya).

Run: `curl -s localhost:3000/api/searches/1`
Expected: JSON dengan `search.status` `"queued"` dan `results: []`.

Hentikan dev server.

- [ ] **Step 5: Commit**

```bash
git add src/app/api
git commit -m "feat: add API routes for countries, cities, searches and leads

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: UI pencarian & lead tersimpan

**Files:**
- Create: `src/app/search/page.tsx`, `src/app/leads/page.tsx`

**Interfaces:**
- Consumes: endpoint dari Task 10; `listLeads`, `getDb`.

- [ ] **Step 1: Tulis `src/app/search/page.tsx`**

```tsx
'use client'

import { useEffect, useState, type FormEvent } from 'react'

type Country = { code: string; name: string }
type Result = {
  placeId: string
  name: string
  address: string | null
  category: string | null
  city: string | null
  phoneRaw: string | null
}
type SearchState = {
  status: 'queued' | 'running' | 'done' | 'failed'
  resultCount: number
  error: string | null
}

const MAX_OPTIONS = [20, 60, 100, 250, 500]
const RADIUS_OPTIONS = [5, 10, 25, 50]

const inputClass =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-200'

export default function SearchPage() {
  const [countries, setCountries] = useState<Country[]>([])
  const [cities, setCities] = useState<string[]>([])
  const [keyword, setKeyword] = useState('')
  const [country, setCountry] = useState('US')
  const [city, setCity] = useState('')
  const [radiusKm, setRadiusKm] = useState('')
  const [maxResults, setMaxResults] = useState(100)
  const [searchId, setSearchId] = useState<number | null>(null)
  const [search, setSearch] = useState<SearchState | null>(null)
  const [results, setResults] = useState<Result[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/countries')
      .then((r) => r.json())
      .then(setCountries)
  }, [])

  useEffect(() => {
    setCity('')
    setRadiusKm('')
    fetch(`/api/cities?country=${country}`)
      .then((r) => r.json())
      .then(setCities)
  }, [country])

  useEffect(() => {
    if (searchId === null) return
    let stopped = false
    const poll = async () => {
      const res = await fetch(`/api/searches/${searchId}`)
      if (stopped || !res.ok) return
      const data = (await res.json()) as { search: SearchState; results: Result[] }
      setSearch(data.search)
      setResults(data.results)
      if (data.search.status === 'queued' || data.search.status === 'running') {
        setTimeout(poll, 2000)
      }
    }
    poll()
    return () => {
      stopped = true
    }
  }, [searchId])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setMessage(null)
    const res = await fetch('/api/searches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyword,
        country,
        city: city || null,
        radiusKm: radiusKm ? Number(radiusKm) : null,
        maxResults,
      }),
    })
    const data = await res.json()
    if (!res.ok) {
      setMessage(data.error)
      return
    }
    setResults([])
    setSelected(new Set())
    setSearch({ status: 'queued', resultCount: 0, error: null })
    setSearchId(data.id)
  }

  async function save() {
    const res = await fetch('/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ searchId, placeIds: [...selected] }),
    })
    const data = await res.json()
    setMessage(res.ok ? `${data.saved} lead baru disimpan.` : data.error)
    if (res.ok) setSelected(new Set())
  }

  function toggle(placeId: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(placeId)) next.delete(placeId)
      else next.add(placeId)
      return next
    })
  }

  const allSelected = results.length > 0 && selected.size === results.length
  const running = search?.status === 'queued' || search?.status === 'running'

  return (
    <div className="space-y-6 rounded-2xl bg-[#fffdf7] p-6">
      <p className="text-sm text-slate-600">
        Masukkan kata kunci bisnis dan lokasi untuk menarik data bisnis terbaru.
      </p>

      <form onSubmit={submit} className="space-y-4 rounded-xl border border-slate-200 bg-white/60 p-5">
        <div className="grid gap-4 md:grid-cols-3">
          <label className="space-y-1 text-sm">
            <span>Kata kunci</span>
            <input className={inputClass} value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="charcoal" required />
          </label>
          <label className="space-y-1 text-sm">
            <span>Negara</span>
            <select className={inputClass} value={country} onChange={(e) => setCountry(e.target.value)}>
              {countries.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>Kota</span>
            <select className={inputClass} value={city} onChange={(e) => { setCity(e.target.value); if (!e.target.value) setRadiusKm('') }}>
              <option value="">Semua kota</option>
              {cities.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>Radius</span>
            <select className={inputClass} value={radiusKm} onChange={(e) => setRadiusKm(e.target.value)} disabled={!city}>
              <option value="">Otomatis</option>
              {RADIUS_OPTIONS.map((km) => (
                <option key={km} value={km}>
                  {km} km
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>Maksimal hasil</span>
            <select className={inputClass} value={maxResults} onChange={(e) => setMaxResults(Number(e.target.value))}>
              {MAX_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n} hasil
                </option>
              ))}
            </select>
          </label>
        </div>
        <button type="submit" disabled={running} className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-medium text-white shadow hover:bg-amber-600 disabled:opacity-50">
          {running ? 'Mencari...' : 'Cari lead'}
        </button>
        {message && <p className="text-sm text-slate-700">{message}</p>}
      </form>

      <section className="rounded-xl border border-slate-200 bg-white">
        {!search ? (
          <p className="p-10 text-center text-sm text-slate-500">Belum ada hasil. Jalankan pencarian di atas dulu.</p>
        ) : (
          <>
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 text-sm">
              <span>
                {search.status === 'failed'
                  ? `Pencarian gagal: ${search.error}`
                  : running
                    ? `Mencari... ${results.length} hasil sejauh ini.`
                    : `${results.length} hasil ditemukan. Pilih lead yang ingin disimpan.`}
              </span>
              <button onClick={save} disabled={selected.size === 0} className="rounded-lg bg-amber-500 px-3 py-1.5 text-white disabled:opacity-40">
                Simpan {selected.size} lead terpilih
              </button>
            </div>
            <table className="w-full text-left text-sm">
              <thead className="text-slate-500">
                <tr>
                  <th className="w-10 px-4 py-2">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={() => setSelected(allSelected ? new Set() : new Set(results.map((r) => r.placeId)))}
                    />
                  </th>
                  <th className="px-2 py-2">Bisnis</th>
                  <th className="px-2 py-2">Kategori</th>
                  <th className="px-2 py-2">Kota</th>
                  <th className="px-2 py-2">Telepon</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.placeId} className="border-t border-slate-100">
                    <td className="px-4 py-3">
                      <input type="checkbox" checked={selected.has(r.placeId)} onChange={() => toggle(r.placeId)} />
                    </td>
                    <td className="px-2 py-3">
                      <div className="font-medium">{r.name}</div>
                      <div className="text-xs text-slate-500">{r.address}</div>
                    </td>
                    <td className="px-2 py-3">{r.category ?? '-'}</td>
                    <td className="px-2 py-3">{r.city ?? '-'}</td>
                    <td className="px-2 py-3">{r.phoneRaw ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  )
}
```

- [ ] **Step 2: Tulis `src/app/leads/page.tsx`**

```tsx
import { getDb } from '@/lib/db/client'
import { listLeads } from '@/lib/leads/repo'

export const dynamic = 'force-dynamic'

const WA_LABELS: Record<string, string> = {
  new: 'Baru',
  queued: 'Antri',
  contacted: 'Sudah dihubungi',
  invalid: 'Bukan WA',
  skipped_landline: 'Telepon kantor',
  no_phone: 'Tanpa nomor',
}

export default function LeadsPage() {
  const leads = listLeads(getDb())
  return (
    <div className="rounded-2xl bg-[#fffdf7] p-6">
      <h1 className="mb-4 text-lg font-semibold">Lead tersimpan ({leads.length})</h1>
      {leads.length === 0 ? (
        <p className="text-sm text-slate-500">Belum ada lead. Simpan dari halaman Cari Lead.</p>
      ) : (
        <table className="w-full rounded-xl bg-white text-left text-sm">
          <thead className="text-slate-500">
            <tr>
              <th className="px-4 py-2">Bisnis</th>
              <th className="px-2 py-2">Kategori</th>
              <th className="px-2 py-2">Kota</th>
              <th className="px-2 py-2">Telepon</th>
              <th className="px-2 py-2">Status WA</th>
            </tr>
          </thead>
          <tbody>
            {leads.map((l) => (
              <tr key={l.id} className="border-t border-slate-100">
                <td className="px-4 py-3 font-medium">{l.name}</td>
                <td className="px-2 py-3">{l.category ?? '-'}</td>
                <td className="px-2 py-3">{l.city ?? '-'}</td>
                <td className="px-2 py-3">{l.phoneE164 ?? '-'}</td>
                <td className="px-2 py-3">{WA_LABELS[l.waStatus] ?? l.waStatus}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
```

- [ ] **Step 3: Typecheck & build**

Run: `npm run typecheck && npm run build`
Expected: keduanya sukses; output build mencantumkan `/search` dan `/leads`.

- [ ] **Step 4: Verifikasi di browser dengan data palsu**

Buat file kota sementara untuk tes UI (dihapus di Step 5):

```bash
mkdir -p data/cities && echo '[{"name":"Dubai","lat":25.2,"lng":55.3,"population":3000000}]' > data/cities/AE.json
```

Jalankan `npm run dev`, buka `http://localhost:3000/search`. Pastikan:
- Dropdown Negara berisi "United Arab Emirates", Kota berisi "Semua kota" dan "Dubai".
- Radius nonaktif ("Otomatis") saat "Semua kota", aktif saat Dubai dipilih.
- Submit tanpa kata kunci ditolak browser (atribut `required`).
- Submit "charcoal" → status "Mencari... 0 hasil sejauh ini." (worker belum jalan, job tetap `queued`).

Hentikan dev server.

- [ ] **Step 5: Bersihkan data tes & commit**

```bash
rm data/cities/AE.json
git add src/app/search src/app/leads
git commit -m "feat: add lead search UI and saved leads page

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Data kota nyata & uji end-to-end dengan API key asli

**Files:**
- Create: `data/cities/*.json` (generated)
- Modify: `.env.local` (tidak di-commit)

- [ ] **Step 1: Download dataset GeoNames**

**Minta izin user dulu** sebelum mengunduh: file `cities15000.zip` dari `https://download.geonames.org/export/dump/cities15000.zip` (sekitar 3 MB, lisensi CC BY 4.0). Setelah disetujui:

```bash
mkdir -p data/raw && curl -L -o data/raw/cities15000.zip https://download.geonames.org/export/dump/cities15000.zip && unzip -o data/raw/cities15000.zip -d data/raw
```

Expected: `data/raw/cities15000.txt` ada (`data/raw/` di-ignore git).

- [ ] **Step 2: Bangun index kota**

Run: `npm run cities -- data/raw/cities15000.txt`
Expected: `Wrote <~240> country files to .../data/cities`.

Run: `node -e "const c=require('./data/cities/US.json');console.log(c.length,c[0].name)"`
Expected: `200 New York City` (atau nama kota terbesar AS menurut GeoNames).

- [ ] **Step 3: Isi `.env.local`**

Minta user mengisi sendiri `GOOGLE_PLACES_API_KEY` (jangan diketik oleh agen):

```
GOOGLE_PLACES_API_KEY=<diisi user>
DATABASE_PATH=./data/leadmap.db
```

- [ ] **Step 4: Uji end-to-end**

Jalankan dua proses: `npm run dev` dan `npm run worker`. Di `http://localhost:3000/search`:
1. Kata kunci `charcoal`, Negara `United Arab Emirates`, Kota `Semua kota`, Maksimal `20 hasil` → klik **Cari lead**.
2. Expected: dalam beberapa detik muncul hingga 20 hasil, kolom Kategori berbahasa Indonesia (mis. "Pemasok batu bara"), kolom Kota terisi, kolom Telepon terisi untuk sebagian besar baris.
3. Centang 3 baris → **Simpan 3 lead terpilih** → pesan "3 lead baru disimpan."
4. Buka `/leads` → 3 lead dengan nomor E.164 dan Status WA.

Catat biaya: satu pencarian 20 hasil ≈ 1–2 request Text Search.

- [ ] **Step 5: Jalankan seluruh test & commit data kota**

Run: `npm test && npm run typecheck`
Expected: semua PASS.

```bash
git add data/cities
git commit -m "chore: add GeoNames city index (top 200 per country, CC BY 4.0)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
