import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { AiResponder } from '@/lib/ai/responder'
import { pendingHumanAlerts } from '@/lib/alerts/human'
import { addMessage, flagNeedsHuman, getOrCreateConversation } from '@/lib/conversations/repo'
import { messages } from '@/lib/db/schema'
import { readLeadPhotos } from '@/lib/inbound/photos'
import { imageMimeType, saveImage } from '@/lib/media/store'
import { hasImage } from '@/lib/wa-linked/messages'
import { testDb } from '../helpers/db'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-21T07:00:00Z')
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])

function fakeVision(note = 'Bukti transfer: berhasil, Rp44.000, BCA, ke 7361690315 a.n. MAULANA YUSUF, 15/10/2026 18:51') {
  const seen: { data: Buffer; mimeType: string }[] = []
  const ai = {
    respond: async () => ({ reply: '', intent: 'question' as const }),
    readImage: async (image: { data: Buffer; mimeType: string }) => {
      seen.push(image)
      return note
    },
  } satisfies AiResponder
  return { ai, seen }
}

describe('readLeadPhotos', () => {
  it('writes what a saved photo shows into the message once, then forgets the file', async () => {
    const db = testDb()
    const dir = mkdtempSync(path.join(tmpdir(), 'media-'))
    const lead = insertLead(db, { phoneE164: '+6285710303705' })
    const conv = getOrCreateConversation(db, lead.id, NOW)
    const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: '[Foto] Oke sudah saya transfer yaaa', waMessageId: 'ABC123' }, NOW)
    saveImage('ABC123', JPEG, dir)
    const { ai, seen } = fakeVision()

    expect(await readLeadPhotos(db, ai, NOW, dir)).toBe(1)
    expect(seen).toEqual([{ data: JPEG, mimeType: 'image/jpeg' }])
    expect(db.select().from(messages).where(eq(messages.id, msg.id)).get()!.body).toBe(
      '[Foto] Oke sudah saya transfer yaaa\n[Isi foto: Bukti transfer: berhasil, Rp44.000, BCA, ke 7361690315 a.n. MAULANA YUSUF, 15/10/2026 18:51]',
    )
    expect(existsSync(path.join(dir, 'ABC123.img'))).toBe(false)
    expect(await readLeadPhotos(db, ai, NOW, dir)).toBe(0) // read once

    // The owner is told to check the bank statement, with the details in the alert.
    flagNeedsHuman(db, conv.id)
    const [alert] = pendingHumanAlerts(db)
    expect(alert.reason).toContain('bukti transfer')
    expect(alert.question).toContain('Rp44.000')
  })

  it('skips photos without a saved file and messages that are not photos', async () => {
    const db = testDb()
    const dir = mkdtempSync(path.join(tmpdir(), 'media-'))
    const lead = insertLead(db)
    const conv = getOrCreateConversation(db, lead.id, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: '[Foto]', waMessageId: 'NOFILE' }, NOW)
    addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body: 'halo', waMessageId: 'TEXT1' }, NOW)
    saveImage('TEXT1', JPEG, dir)
    const { ai, seen } = fakeVision()
    expect(await readLeadPhotos(db, ai, NOW, dir)).toBe(0)
    expect(seen).toHaveLength(0)
  })
})

describe('photo helpers', () => {
  it('recognises image types and photo messages inside wrappers', () => {
    expect(imageMimeType(JPEG)).toBe('image/jpeg')
    expect(imageMimeType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe('image/png')
    expect(imageMimeType(Buffer.from('hello'))).toBeNull()
    expect(hasImage({ imageMessage: { caption: 'x' } })).toBe(true)
    expect(hasImage({ ephemeralMessage: { message: { imageMessage: {} } } })).toBe(true)
    expect(hasImage({ conversation: 'halo' })).toBe(false)
  })
})
