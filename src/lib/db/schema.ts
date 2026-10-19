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