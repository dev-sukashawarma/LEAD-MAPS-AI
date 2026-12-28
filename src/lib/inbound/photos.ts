import { and, eq, gte, isNotNull, isNull, like } from 'drizzle-orm'
import type { AiResponder } from '@/lib/ai/responder'
import type { Db } from '@/lib/db/client'
import { conversations, messages } from '@/lib/db/schema'
import { imageMimeType, MAX_IMAGE_BYTES } from '@/lib/media/store'

/** Marks what the AI saw in a photo, appended to the "[Foto] caption" message. */
export const PHOTO_NOTE = '[Isi foto:'

const RECENT_MS = 60 * 60_000
const DOWNLOAD_TIMEOUT_MS = 10_000

/** Messages whose photo was already tried, per database, so a photo that fails is not paid for again and again. */
const tried = new WeakMap<Db, Set<number>>()

/** Downloads a lead's photo from SendWia's storage (public links, kept 30 days); null when it is too big. */
export async function downloadPhoto(url: string): Promise<Buffer | null> {
  const { protocol, hostname } = new URL(url)
  if (protocol !== 'https:' || !(hostname === 'sendwia.com' || hostname.endsWith('.sendwia.com'))) {
    throw new Error(`Unexpected photo host ${hostname}`)
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), redirect: 'error' })
  if (!res.ok) throw new Error(`Photo download answered ${res.status}`)
  if (Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) return null
  const data = Buffer.from(await res.arrayBuffer())
  return data.length <= MAX_IMAGE_BYTES ? data : null
}

/**
 * Reads photos leads sent (a transfer proof, a product they want) and writes what they show
 * into the message, so the reply AI, the Inbox and the alerts can use it. Each photo is read once.
 */
export async function readLeadPhotos(
  db: Db,
  ai: AiResponder,
  now: Date = new Date(),
  download: (url: string) => Promise<Buffer | null> = downloadPhoto,
): Promise<number> {
  if (!ai.readImage) return 0
  const rows = db
    .select({ id: messages.id, body: messages.body, mediaUrl: messages.mediaUrl })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(
      and(
        isNull(conversations.handledBy), // ChatGercep reads the photos in its own chats
        eq(messages.direction, 'in'),
        like(messages.body, '[Foto]%'),
        isNotNull(messages.mediaUrl),
        gte(messages.createdAt, new Date(now.getTime() - RECENT_MS)),
      ),
    )
    .all()

  const done = tried.get(db) ?? new Set<number>()
  tried.set(db, done)
  let read = 0
  for (const row of rows) {
    if (row.body.includes(PHOTO_NOTE) || done.has(row.id)) continue
    done.add(row.id)
    try {
      const data = await download(row.mediaUrl!)
      const mimeType = data && imageMimeType(data)
      if (!data || !mimeType) continue
      const note = (await ai.readImage({ data, mimeType })).replace(/\s+/g, ' ').trim()
      if (!note) continue
      db.update(messages).set({ body: `${row.body}\n${PHOTO_NOTE} ${note}]` }).where(eq(messages.id, row.id)).run()
      read++
    } catch (err) {
      console.error('Reading a photo failed:', err)
    }
  }
  return read
}
