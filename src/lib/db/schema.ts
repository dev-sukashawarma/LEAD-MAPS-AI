import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { CampaignTemplate } from '@/lib/sendwia/templates'

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date())

export const LEAD_KINDS = ['business', 'investor'] as const
export const INVESTOR_CHECKS = ['investor', 'not_investor', 'unsure'] as const
export const ENRICH_STATUSES = ['none', 'pending', 'done', 'failed'] as const
export const DETAILS_STATUSES = ['pending', 'done', 'failed'] as const

/** The business's own outlets, saved as points to search leads around. */
export const outlets = sqliteTable(
  'outlets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    address: text('address'),
    country: text('country').notNull(),
    lat: real('lat').notNull(),
    lng: real('lng').notNull(),
    /** Google's id; null for a point given as coordinates. */
    placeId: text('place_id'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('outlets_place').on(t.placeId)],
)

export const searches = sqliteTable('searches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  keyword: text('keyword').notNull(),
  country: text('country').notNull(),
  city: text('city'),
  /** One kecamatan of the city to search instead of the whole city. */
  district: text('district'),
  radiusM: integer('radius_m'),
  /** Searched around this point instead of a city; a copy, so it outlives the saved outlet. */
  outlet: text('outlet', { mode: 'json' }).$type<{ name: string; lat: number; lng: number }>(),
  maxResults: integer('max_results').notNull(),
  kind: text('kind', { enum: LEAD_KINDS }).notNull().default('business'),
  /** Every query term for this search; null means just `keyword`. */
  keywords: text('keywords', { mode: 'json' }).$type<string[]>(),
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
    /** Kecamatan, from the search or from "Kec. ..." in the address. */
    district: text('district'),
    lat: real('lat'),
    lng: real('lng'),
    phoneRaw: text('phone_raw'),
    website: text('website'),
    rating: real('rating'),
    ratingCount: integer('rating_count'),
    summary: text('summary'),
    /** Investor searches: whether the AI judged this place a real investor, and why. */
    investorCheck: text('investor_check', { enum: INVESTOR_CHECKS }),
    investorReason: text('investor_reason'),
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

export const EMAIL_STATUSES = ['new', 'queued', 'contacted', 'bounced'] as const

export const leads = sqliteTable('leads', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  placeId: text('place_id').notNull().unique(),
  name: text('name').notNull(),
  address: text('address'),
  category: text('category'),
  city: text('city'),
  /** Kecamatan, for promotions per kecamatan. */
  district: text('district'),
  country: text('country').notNull(),
  lat: real('lat'),
  lng: real('lng'),
  timezone: text('timezone'),
  phoneE164: text('phone_e164'),
  phoneType: text('phone_type').notNull().default('unknown'),
  website: text('website'),
  kind: text('kind', { enum: LEAD_KINDS }).notNull().default('business'),
  email: text('email'),
  linkedin: text('linkedin'),
  rating: real('rating'),
  ratingCount: integer('rating_count'),
  /** Google's short editorial description of the place, when it has one. */
  summary: text('summary'),
  /** The lead website's meta description, read during enrichment. */
  siteDescription: text('site_description'),
  /** Investor leads: the AI's check that this is a real investor (see searchResults). */
  investorCheck: text('investor_check', { enum: INVESTOR_CHECKS }),
  investorReason: text('investor_reason'),
  /** Short AI-written 'Tentang' text shown in the Inbox, cached once generated. */
  about: text('about'),
  enrichStatus: text('enrich_status', { enum: ENRICH_STATUSES }).notNull().default('none'),
  /** Rating/summary lookup for leads saved before searches returned them. */
  detailsStatus: text('details_status', { enum: DETAILS_STATUSES }).notNull().default('done'),
  waStatus: text('wa_status', { enum: WA_STATUSES }).notNull().default('new'),
  /** Email outreach, separate from WhatsApp: new, queued, contacted or bounced. */
  emailStatus: text('email_status', { enum: EMAIL_STATUSES }).notNull().default('new'),
  intent: text('intent'),
  status: text('status', { enum: ['active', 'opted_out'] }).notNull().default('active'),
  sourceSearchId: integer('source_search_id').references(() => searches.id, {
    onDelete: 'set null',
  }),
  createdAt: createdAt(),
})

export type Outlet = typeof outlets.$inferSelect
export type Search = typeof searches.$inferSelect
export type SearchResult = typeof searchResults.$inferSelect
export type Lead = typeof leads.$inferSelect

export type VariableSource = { field: 'name' | 'city' | 'category' } | { text: string }

export const campaigns = sqliteTable('campaigns', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  templateName: text('template_name').notNull(),
  templateLang: text('template_lang').notNull(),
  /** The Meta template that opens the chat; null for batches from before SendWia. */
  template: text('template', { mode: 'json' }).$type<CampaignTemplate>(),
  variableMap: text('variable_map', { mode: 'json' }).$type<VariableSource[]>().notNull(),
  /** Owner's brief for an AI chat batch; used for every reply in it. */
  instructions: text('instructions'),
  /** Promo / product images attached to this batch, sent when the lead replies and asks for them. */
  images: text('images', { mode: 'json' }).$type<string[]>(),
  status: text('status', { enum: ['running', 'paused', 'done'] }).notNull().default('running'),
  createdAt: createdAt(),
})

export const WA_ACCOUNT_STATUSES = ['disconnected', 'connected'] as const
/** The linked device (QR scan) that sends replies from the same number: off, starting, waiting for the scan, ready. */
export const LINK_STATUSES = ['off', 'connecting', 'qr', 'connected'] as const

/** Official WhatsApp numbers of the SendWia account, refreshed from SendWia by the worker. */
export const waAccounts = sqliteTable('wa_accounts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** Name shown in the app, such as "CS 1"; the phone number is shown when empty. */
  label: text('label'),
  /** SendWia account id (acc_...); null for a number from the old QR login, which no longer sends. */
  providerId: text('provider_id').unique(),
  phone: text('phone'),
  status: text('status', { enum: WA_ACCOUNT_STATUSES }).notNull().default('disconnected'),
  error: text('error'),
  /** Replies go out through a linked device of this number when it is connected; openers never do. */
  linkStatus: text('link_status', { enum: LINK_STATUSES }).notNull().default('off'),
  linkQr: text('link_qr'),
  linkError: text('link_error'),
  /** Left by the web app for the worker, which owns the connection. */
  linkCommand: text('link_command', { enum: ['connect', 'logout', 'relink'] }),
  /** Last sign of life of a connected device, so a worker that stopped does not leave it looking ready. */
  linkSeenAt: integer('link_seen_at', { mode: 'timestamp_ms' }),
  /** Earliest time this number may send its next first message (pacing per number). */
  nextAllowedAt: integer('next_allowed_at', { mode: 'timestamp_ms' }),
  createdAt: createdAt(),
})

/**
 * What ChatGercep knows about an opener: `registered` before it is sent, then `confirm` or `cancel` until ChatGercep
 * has accepted that news (`confirmed`, `cancelled`), or `dropped` when it never will.
 */
export const HANDOFF_STATES = ['registered', 'confirm', 'confirmed', 'cancel', 'cancelled', 'dropped'] as const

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
    /** Kept while it is unknown whether a send arrived, so repeating it cannot message the lead twice. */
    idempotencyKey: text('idempotency_key'),
    sentAt: integer('sent_at', { mode: 'timestamp_ms' }),
    /** Number that sends this first message; empty means the first connected number. */
    waAccountId: integer('wa_account_id').references(() => waAccounts.id, { onDelete: 'set null' }),
    /** Name of this opener at ChatGercep, kept over retries; null while the AI here answers the lead. */
    handoffId: text('handoff_id'),
    handoffState: text('handoff_state', { enum: HANDOFF_STATES }),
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
  /** Number this chat happens on; replies go out from it. Empty means the first connected number. */
  waAccountId: integer('wa_account_id').references(() => waAccounts.id, { onDelete: 'set null' }),
  /** Phone number of ours that opened this chat; messages reaching another number are not part of it. */
  waFromPhone: text('wa_from_phone'),
  /** 'chatgercep': ChatGercep answers this lead and the AI here stays out of the chat. Null: the AI here answers. */
  handledBy: text('handled_by', { enum: ['chatgercep'] }),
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
  /** 'chatgercep': an answer SendWia reported in a chat ChatGercep handles. */
  author: text('author', { enum: ['lead', 'ai', 'human', 'template', 'chatgercep'] }).notNull(),
  body: text('body').notNull(),
  mediaUrl: text('media_url'),
  waMessageId: text('wa_message_id').unique(),
  /** Id under which SendWia reported a message of ours that left through the linked device. */
  echoId: text('echo_id'),
  status: text('status'),
  createdAt: createdAt(),
})

/** One email conversation per lead, kept apart from WhatsApp chats. */
export const emailThreads = sqliteTable('email_threads', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  leadId: integer('lead_id')
    .notNull()
    .unique()
    .references(() => leads.id, { onDelete: 'cascade' }),
  subject: text('subject').notNull(),
  /** Owner's brief for this lead's emails; the global brief is used when empty. */
  instructions: text('instructions'),
  mode: text('mode', { enum: ['ai', 'human'] }).notNull().default('ai'),
  needsHuman: integer('needs_human', { mode: 'boolean' }).notNull().default(false),
  aiReplyCount: integer('ai_reply_count').notNull().default(0),
  lastInboundAt: integer('last_inbound_at', { mode: 'timestamp_ms' }),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
})

export const emailMessages = sqliteTable('email_messages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  threadId: integer('thread_id')
    .notNull()
    .references(() => emailThreads.id, { onDelete: 'cascade' }),
  direction: text('direction', { enum: ['in', 'out'] }).notNull(),
  author: text('author', { enum: ['lead', 'ai', 'human'] }).notNull(),
  subject: text('subject'),
  body: text('body').notNull(),
  /** RFC 5322 Message-ID, used to thread replies and skip duplicates. */
  messageId: text('message_id').unique(),
  /** Outgoing: pending, sent or failed. Incoming: null until the AI has dealt with it, then handled. */
  status: text('status'),
  /** Incoming message sent by an autoresponder (out-of-office and the like). */
  autoReply: integer('auto_reply', { mode: 'boolean' }).notNull().default(false),
  createdAt: createdAt(),
})

export const emailOutbox = sqliteTable(
  'email_outbox',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    leadId: integer('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    instructions: text('instructions'),
    status: text('status', { enum: ['pending', 'sending', 'sent', 'failed'] })
      .notNull()
      .default('pending'),
    attempts: integer('attempts').notNull().default(0),
    sendAfter: integer('send_after', { mode: 'timestamp_ms' }).notNull(),
    lastError: text('last_error'),
    sentAt: integer('sent_at', { mode: 'timestamp_ms' }),
  },
  (t) => [uniqueIndex('email_outbox_lead').on(t.leadId)],
)

export type EmailThread = typeof emailThreads.$inferSelect
export type EmailMessage = typeof emailMessages.$inferSelect

export const optOuts = sqliteTable('opt_outs', {
  phoneE164: text('phone_e164').primaryKey(),
  reason: text('reason').notNull(),
  createdAt: createdAt(),
})

export type AiReplyPayload = { conversationId: number; messageId: number; forceReply?: boolean }

export const jobs = sqliteTable('jobs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  type: text('type', { enum: ['ai_reply'] }).notNull(),
  payload: text('payload', { mode: 'json' }).$type<AiReplyPayload>().notNull(),
  status: text('status', { enum: ['pending', 'done'] }).notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  createdAt: createdAt(),
})

/**
 * Extra logins, each with its own workspace (a separate database). Kept in the main database;
 * the admin from APP_USERNAME/APP_PASSWORD owns the main workspace.
 */
export const appUsers = sqliteTable('app_users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  /** scrypt$<salt>$<hash>, never the password itself. */
  passwordHash: text('password_hash').notNull(),
  /** Folder name of this user's workspace under storage/workspaces/. */
  workspace: text('workspace').notNull().unique(),
  createdAt: createdAt(),
})

/** Telegram chats that get notifications from the bot: the owner, team members or a group. */
export const telegramRecipients = sqliteTable('telegram_recipients', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chatId: integer('chat_id').notNull().unique(),
  name: text('name').notNull(),
  /** 'all': every AI/lead message; 'alerts': only chats that need a person. */
  scope: text('scope', { enum: ['all', 'alerts'] }).notNull().default('all'),
  createdAt: createdAt(),
})

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>(),
})

export type Campaign = typeof campaigns.$inferSelect
export type WaAccount = typeof waAccounts.$inferSelect
export type AppUser = typeof appUsers.$inferSelect
export type TelegramRecipient = typeof telegramRecipients.$inferSelect
export type OutboxItem = typeof outbox.$inferSelect
export type Conversation = typeof conversations.$inferSelect
export type Message = typeof messages.$inferSelect
export type Job = typeof jobs.$inferSelect
/** Purchases from the bot24jam.com checkout (kept in the main workspace's database). */
export const orders = sqliteTable(
  'orders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** Public order number, also the gateway's order/reference id: BPB-XXXXXXXX. */
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    phone: text('phone').notNull(),
    amount: integer('amount').notNull(),
    /** qris | bca | bni | bri | mandiri | permata | cimb */
    method: text('method').notNull(),
    gateway: text('gateway', { enum: ['ipaymu', 'midtrans'] }).notNull(),
    status: text('status', { enum: ['pending', 'paid', 'expired', 'failed'] }).notNull().default('pending'),
    /** The gateway's own transaction id. */
    gatewayRef: text('gateway_ref'),
    /** VA number, or the Mandiri bill key. */
    payNumber: text('pay_number'),
    /** Mandiri Bill Payment company code. */
    billerCode: text('biller_code'),
    /** QRIS payload, drawn as a QR code on the payment page. */
    qrString: text('qr_string'),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    paidAt: integer('paid_at', { mode: 'timestamp_ms' }),
    checkedAt: integer('checked_at', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
  },
  (t) => [index('orders_status').on(t.status)],
)

export type Order = typeof orders.$inferSelect
