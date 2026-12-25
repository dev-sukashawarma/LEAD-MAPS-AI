import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiResponder } from '@/lib/ai/responder'
import { pendingHumanAlerts } from '@/lib/alerts/human'
import { addMessage, flagNeedsHuman, getOrCreateConversation } from '@/lib/conversations/repo'
import { conversations, messages } from '@/lib/db/schema'
import { downloadPhoto, readLeadPhotos } from '@/lib/inbound/photos'
import { imageMimeType, MAX_IMAGE_BYTES } from '@/lib/media/store'
import { testDb } from '../helpers/db'
import { GIF, JPEG, PNG, WEBP } from '../helpers/images'
import { insertLead } from '../helpers/leads'

const NOW = new Date('2026-10-21T07:00:00Z')
const URL_A = 'https://media.sendwia.com/wa_in_a.jpg'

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

/** A chat with one message from the lead. */
function received(body: string, mediaUrl: string | null, at = NOW) {
  const db = testDb()
  const conv = getOrCreateConversation(db, insertLead(db).id, NOW)
  const msg = addMessage(db, { conversationId: conv.id, direction: 'in', author: 'lead', body, mediaUrl }, at)
  return { db, conv, bodyNow: () => db.select().from(messages).where(eq(messages.id, msg.id)).get()!.body }
}

describe('readLeadPhotos', () => {
  it('writes what a photo shows into the message once', async () => {
    const { db, conv, bodyNow } = received('[Foto] Oke sudah saya transfer yaaa', URL_A)
    const { ai, seen } = fakeVision()
    const download = vi.fn(async () => JPEG)

    expect(await readLeadPhotos(db, ai, NOW, download)).toBe(1)
    expect(download).toHaveBeenCalledWith(URL_A)
    expect(seen).toEqual([{ data: JPEG, mimeType: 'image/jpeg' }])
    expect(bodyNow()).toBe(
      '[Foto] Oke sudah saya transfer yaaa\n[Isi foto: Bukti transfer: berhasil, Rp44.000, BCA, ke 7361690315 a.n. MAULANA YUSUF, 15/10/2026 18:51]',
    )
    expect(await readLeadPhotos(db, ai, NOW, download)).toBe(0)
    expect(download).toHaveBeenCalledTimes(1)

    // The owner is told to check the bank statement, with the details in the alert.
    flagNeedsHuman(db, conv.id)
    db.update(conversations).set({ lastInboundAt: NOW }).run()
    const [alert] = pendingHumanAlerts(db, undefined, NOW)
    expect(alert.reason).toContain('bukti transfer')
    expect(alert.question).toContain('Rp44.000')
  })

  it.each([
    ['a photo without an address', '[Foto]', null, NOW],
    ['a text message', 'halo', URL_A, NOW],
    ['an old photo', '[Foto]', URL_A, new Date(NOW.getTime() - 2 * 60 * 60_000)],
  ])('skips %s', async (_name, body, url, at) => {
    const { db, bodyNow } = received(body, url, at)
    const { ai, seen } = fakeVision()
    const download = vi.fn(async () => JPEG)
    expect(await readLeadPhotos(db, ai, NOW, download)).toBe(0)
    expect(download).not.toHaveBeenCalled()
    expect(seen).toHaveLength(0)
    expect(bodyNow()).toBe(body)
  })

  it.each([
    ['fails to download', async () => Promise.reject(new Error('Photo download answered 404'))],
    ['is too big', async () => null],
    ['is not an image', async () => Buffer.from('<html>')],
  ])('tries a photo that %s only once', async (_name, answer) => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db, bodyNow } = received('[Foto]', URL_A)
    const { ai, seen } = fakeVision()
    const download = vi.fn(answer)
    expect(await readLeadPhotos(db, ai, NOW, download)).toBe(0)
    expect(await readLeadPhotos(db, ai, NOW, download)).toBe(0)
    expect(download).toHaveBeenCalledTimes(1)
    expect(seen).toHaveLength(0)
    expect(bodyNow()).toBe('[Foto]')
    quiet.mockRestore()
  })
})

describe('downloadPhoto', () => {
  afterEach(() => vi.unstubAllGlobals())
  const answers = (res: Response) => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => res)
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('downloads from the SendWia storage without following redirects or sending a key', async () => {
    const fetchMock = answers(new Response(new Uint8Array(JPEG)))
    expect(await downloadPhoto(URL_A)).toEqual(JPEG)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'error' })
    expect(fetchMock.mock.calls[0][1]).not.toHaveProperty('headers')
  })

  it.each(['http://media.sendwia.com/a.jpg', 'https://169.254.169.254/meta', 'https://sendwia.com.evil.id/a.jpg', 'https://evilsendwia.com/a.jpg'])(
    'refuses %s',
    async (url) => {
      const fetchMock = answers(new Response(''))
      await expect(downloadPhoto(url)).rejects.toThrow('Unexpected photo host')
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it('gives up on photos above the limit, announced or not, and on errors', async () => {
    answers(new Response('x', { headers: { 'content-length': String(MAX_IMAGE_BYTES + 1) } }))
    expect(await downloadPhoto(URL_A)).toBeNull()
    answers(new Response(new Uint8Array(MAX_IMAGE_BYTES + 1)))
    expect(await downloadPhoto(URL_A)).toBeNull()
    answers(new Response('gone', { status: 404 }))
    await expect(downloadPhoto(URL_A)).rejects.toThrow('404')
  })
})

describe('imageMimeType', () => {
  it('recognises images by their first bytes', () => {
    expect([JPEG, PNG, WEBP, GIF, Buffer.from('hello'), Buffer.alloc(0)].map(imageMimeType)).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      null,
      null,
    ])
  })
})
