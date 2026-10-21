import { and, eq, gte, isNotNull, like } from 'drizzle-orm'
import type { AiResponder } from '@/lib/ai/responder'
import type { Db } from '@/lib/db/client'
import { messages } from '@/lib/db/schema'
import { imageMimeType, mediaDir, takeImage } from '@/lib/media/store'

/** Marks what the AI saw in a photo, appended to the "[Foto] caption" message. */
export const PHOTO_NOTE = '[Isi foto:'

const RECENT_MS = 60 * 60_000

/**
 * Reads photos leads sent (a transfer proof, a product they want) and writes what they show
 * into the message, so the reply AI, the Inbox and the alerts can use it. Each photo is read once.
 */
export async function readLeadPhotos(db: Db, ai: AiResponder, now: Date = new Date(), dir: string = mediaDir()): Promise<number> {
  if (!ai.readImage) return 0
  const rows = db
    .select({ id: messages.id, body: messages.body, waMessageId: messages.waMessageId })
    .from(messages)
    .where(
      and(
        eq(messages.direction, 'in'),
        like(messages.body, '[Foto]%'),
        isNotNull(messages.waMessageId),
        gte(messages.createdAt, new Date(now.getTime() - RECENT_MS)),
      ),
    )
    .all()

  let read = 0
  for (const row of rows) {
    if (row.body.includes(PHOTO_NOTE)) continue
    const data = takeImage(row.waMessageId!, dir)
    const mimeType = data && imageMimeType(data)
    if (!data || !mimeType) continue
    try {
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
