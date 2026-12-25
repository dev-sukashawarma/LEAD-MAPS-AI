import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/upload/route'
import { GET } from '@/app/api/media/uploads/[filename]/route'
import { MAX_IMAGE_BYTES } from '@/lib/media/store'
import { GIF, JPEG, PNG, WEBP } from '../helpers/images'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'uploads-'))
  vi.stubEnv('UPLOADS_DIR', dir)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

const file = (name: string, data: Uint8Array) => new File([new Uint8Array(data)], name)

function upload(files: File[], field = 'files') {
  const body = new FormData()
  for (const f of files) body.append(field, f)
  return POST(new Request('http://localhost/api/upload', { method: 'POST', body }))
}

describe('Upload API routes', () => {
  it('uploads multi-image files and allows fetching them', async () => {
    const res = await upload([file('produk1.png', PNG), file('promo 2.JPG', JPEG)])
    expect(res.status).toBe(201)
    const { files } = await res.json()
    expect(files.map((f: { originalName: string }) => f.originalName)).toEqual(['produk1.png', 'promo 2.JPG'])
    expect(files[0].url).toBe(`/api/media/uploads/${files[0].filename}`)
    expect(files[1].filename).toMatch(/promo_2\.jpg$/)
    expect(readdirSync(dir).sort()).toEqual(files.map((f: { filename: string }) => f.filename).sort())

    const { filename } = files[0]
    const got = await GET(new Request(`http://localhost/api/media/uploads/${filename}`), { params: Promise.resolve({ filename }) })
    expect(got.status).toBe(200)
    expect(got.headers.get('Content-Type')).toBe('image/png')
    expect(Buffer.from(await got.arrayBuffer())).toEqual(PNG)
  })

  it('accepts a single file and names it after its content, not its extension', async () => {
    const res = await upload([file('../../nakal.php', JPEG)], 'file')
    expect(res.status).toBe(201)
    expect((await res.json()).files[0].filename).toMatch(/^promo-\d+-[0-9a-f]{8}-nakal\.jpg$/)
  })

  it.each([
    ['text', Buffer.from('hello world text file')],
    ['WebP', WEBP],
    ['GIF', GIF],
  ])('rejects %s, which WhatsApp does not take', async (_name, data) => {
    const res = await upload([file('foto.jpg', data)])
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('JPG atau PNG')
    expect(readdirSync(dir)).toEqual([])
  })

  it('takes photos up to 5 MB', async () => {
    const sized = (bytes: number) => file('besar.jpg', Buffer.concat([JPEG, Buffer.alloc(bytes - JPEG.length)]))
    expect(MAX_IMAGE_BYTES).toBe(5 * 1024 * 1024)
    expect((await upload([sized(MAX_IMAGE_BYTES)])).status).toBe(201)
    const res = await upload([sized(MAX_IMAGE_BYTES + 1)])
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('5 MB')
  })

  it('needs a file', async () => {
    expect((await upload([])).status).toBe(400)
  })
})
