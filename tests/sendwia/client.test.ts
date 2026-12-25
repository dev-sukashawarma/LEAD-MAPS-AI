import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_IMAGE_BYTES } from '@/lib/media/store'
import { SendwiaWhatsApp } from '@/lib/sendwia/client'
import { testDb } from '../helpers/db'
import { JPEG, PNG, WEBP } from '../helpers/images'
import { fakeSendwia } from '../helpers/sendwia'
import { linkWhatsApp } from '../helpers/wa'

function setup() {
  const db = testDb()
  const first = linkWhatsApp(db, '+628111', null, { providerId: 'acc_first' })
  const second = linkWhatsApp(db, '+628222', 'CS 2', { providerId: 'acc_second' })
  const offline = linkWhatsApp(db, '+628333', 'CS 3', { providerId: 'acc_offline', status: 'disconnected' })
  const sendwia = fakeSendwia()
  return { db, first, second, offline, sendwia, wa: new SendwiaWhatsApp(db, sendwia.api), sent: () => sendwia.to('POST /messages') }
}

describe('sending number', () => {
  it('sends from the number the chat is on, else from the first connected one', async () => {
    const { wa, second, sent } = setup()
    await wa.sendText('+6281234500000', 'Halo', second.id)
    await wa.sendText('+6281234500000', 'Halo')
    await wa.sendText('+6281234500000', 'Halo', null)
    expect(sent().map((r) => r.body.from)).toEqual(['acc_second', 'acc_first', 'acc_first'])
  })

  it('refuses rather than switching numbers when the chat’s number is offline or gone', async () => {
    const { db, wa, offline, sent } = setup()
    const old = linkWhatsApp(db, '+628444', null, { providerId: null })
    await expect(async () => wa.sendText('+62812', 'Halo', offline.id)).rejects.toThrow('CS 3 sedang tidak terhubung')
    await expect(async () => wa.sendText('+62812', 'Halo', old.id)).rejects.toThrow('+628444 sedang tidak terhubung')
    await expect(async () => wa.sendText('+62812', 'Halo', 999)).rejects.toThrow('999 sedang tidak terhubung')
    expect(sent()).toHaveLength(0)
  })

  it('says so when no number is connected at all', async () => {
    const wa = new SendwiaWhatsApp(testDb(), fakeSendwia().api)
    await expect(async () => wa.sendText('+62812', 'Halo')).rejects.toThrow('Belum ada nomor WhatsApp yang terhubung')
  })

  // alerts/human.ts relies on .catch().
  it('reports an offline number through the promise, like every other failure', async () => {
    const { wa, offline } = setup()
    const caught = await wa.sendText('+62812', 'Halo', offline.id).catch((err: Error) => err.message)
    expect(caught).toContain('sedang tidak terhubung')
  })
})

describe('messages', () => {
  it('sends a template with its variables in order', async () => {
    const { wa, sent } = setup()
    expect(await wa.sendTemplate('+62 812-3450-0000', { id: 44, params: ['Toko Maju', 'Bandung'] }, null, { idempotencyKey: 'key-1' })).toEqual({ messageId: 'wamid.s1' })
    expect(sent()[0].headers['idempotency-key']).toBe('key-1')
    expect(sent()[0].body).toEqual({
      from: 'acc_first',
      to: '6281234500000',
      type: 'template',
      template_id: 44,
      components: [{ type: 'body', parameters: [{ type: 'text', text: 'Toko Maju' }, { type: 'text', text: 'Bandung' }] }],
    })
  })

  it('leaves components out for a template without variables', async () => {
    const { wa, sent } = setup()
    await wa.sendTemplate('+6281234500000', { id: 45, params: [] })
    expect(sent()[0].body).toEqual({ from: 'acc_first', to: '6281234500000', type: 'template', template_id: 45 })
  })

  it('sends free text', async () => {
    const { wa, sent } = setup()
    await wa.sendText('+6281234500000', 'Halo Kak', null, { idempotencyKey: 'key-2' })
    expect(sent()[0]).toMatchObject({ headers: { 'idempotency-key': 'key-2' }, body: { type: 'text', text: { body: 'Halo Kak' } } })
  })
})

describe('photos', () => {
  let root: string
  let dir: string
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'sendwia-'))
    dir = path.join(root, 'data', 'uploads')
    mkdirSync(dir, { recursive: true })
    vi.stubEnv('UPLOADS_DIR', dir)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })

  it('uploads a photo of ours once and reuses its address for every lead', async () => {
    const { wa, sendwia, sent } = setup()
    writeFileSync(path.join(dir, 'promo.png'), PNG)
    await wa.sendImage('+62811', '/api/media/uploads/promo.png', 'Promo minggu ini')
    await wa.sendImage('+62812', '/api/media/uploads/promo.png')
    expect(sendwia.to('POST /media')).toHaveLength(1)
    const file = sendwia.to('POST /media')[0].form!.get('file') as File
    expect([file.name, file.type, Buffer.from(await file.arrayBuffer())]).toEqual(['promo.png', 'image/png', PNG])
    expect(sent().map((r) => r.body.image)).toEqual([
      { link: 'https://media.sendwia.com/promo.png', caption: 'Promo minggu ini' },
      { link: 'https://media.sendwia.com/promo.png' },
    ])
  })

  it('uploads again when the file changed', async () => {
    const { wa, sendwia } = setup()
    const file = path.join(dir, 'promo.jpg')
    writeFileSync(file, JPEG)
    await wa.sendImage('+62811', 'promo.jpg')
    utimesSync(file, new Date('2030-01-01'), new Date('2030-01-01'))
    await wa.sendImage('+62811', 'promo.jpg')
    expect(sendwia.to('POST /media')).toHaveLength(2)
  })

  it('passes a public address through', async () => {
    const { wa, sendwia, sent } = setup()
    await wa.sendImage('+62811', 'https://cdn.example/foto.jpg')
    expect(sendwia.to('POST /media')).toHaveLength(0)
    expect(sent()[0].body.image).toEqual({ link: 'https://cdn.example/foto.jpg' })
  })

  it('refuses types and sizes WhatsApp does not take, and missing files', async () => {
    const { wa, sendwia } = setup()
    writeFileSync(path.join(dir, 'a.webp'), WEBP)
    writeFileSync(path.join(dir, 'fake.jpg'), 'hello')
    writeFileSync(path.join(dir, 'big.jpg'), Buffer.concat([JPEG, Buffer.alloc(MAX_IMAGE_BYTES)]))
    await expect(wa.sendImage('+62811', 'a.webp')).rejects.toThrow('JPG atau PNG')
    await expect(wa.sendImage('+62811', 'fake.jpg')).rejects.toThrow('JPG atau PNG')
    await expect(wa.sendImage('+62811', 'big.jpg')).rejects.toThrow('5 MB')
    await expect(wa.sendImage('+62811', 'hilang.jpg')).rejects.toThrow('tidak ditemukan: hilang.jpg')
    expect(sendwia.requests).toHaveLength(0)
  })

  it('never reads outside the uploads folder', async () => {
    const { wa, sendwia } = setup()
    // Real photos next to and above the folder, so a traversal would be sent and not just fail on its type.
    writeFileSync(path.join(root, '.env.local'), JPEG)
    writeFileSync(path.join(root, 'data', 'rahasia.jpg'), JPEG)
    for (const ref of ['../../.env.local', '/api/media/uploads/../../../.env.local', '../rahasia.jpg', path.join(root, '.env.local')]) {
      await expect(wa.sendImage('+62811', ref)).rejects.toThrow('tidak ditemukan')
    }
    expect(sendwia.requests).toHaveLength(0)
  })
})
