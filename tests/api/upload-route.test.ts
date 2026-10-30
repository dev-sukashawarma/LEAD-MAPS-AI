import { describe, expect, it } from 'vitest'
import { POST } from '@/app/api/upload/route'
import { GET } from '@/app/api/media/uploads/[filename]/route'

describe('Upload API routes', () => {
  it('uploads multi-image files and allows fetching them', async () => {
    const formData = new FormData()

    // 1x1 PNG image buffer
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
      0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
      0x42, 0x60, 0x82,
    ])

    const file1 = new File([pngBytes], 'produk1.png', { type: 'image/png' })
    const file2 = new File([pngBytes], 'promo2.png', { type: 'image/png' })

    formData.append('files', file1)
    formData.append('files', file2)

    const req = new Request('http://localhost/api/upload', {
      method: 'POST',
      body: formData,
    })

    const res = await POST(req)
    expect(res.status).toBe(201)
    const data = await res.json()
    expect(data.files).toHaveLength(2)
    expect(data.files[0].url).toContain('/api/media/uploads/')
    expect(data.files[0].originalName).toBe('produk1.png')
    expect(data.files[1].originalName).toBe('promo2.png')

    // Test GET /api/media/uploads/[filename]
    const filename = data.files[0].filename
    const getRes = await GET(new Request(`http://localhost/api/media/uploads/${filename}`), {
      params: Promise.resolve({ filename }),
    })
    expect(getRes.status).toBe(200)
    expect(getRes.headers.get('Content-Type')).toBe('image/png')
    const fetchedBytes = new Uint8Array(await getRes.arrayBuffer())
    expect(fetchedBytes.length).toBe(pngBytes.length)
  })

  it('rejects non-image uploads', async () => {
    const formData = new FormData()
    const textFile = new File(['hello world text file'], 'doc.txt', { type: 'text/plain' })
    formData.append('files', textFile)

    const req = new Request('http://localhost/api/upload', {
      method: 'POST',
      body: formData,
    })

    const res = await POST(req)
    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.error).toContain('bukan format gambar')
  })
})
