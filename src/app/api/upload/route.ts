import { NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { imageMimeType, MAX_IMAGE_BYTES, saveUploadedFile } from '@/lib/media/store'
import { WHATSAPP_IMAGE_TYPES } from '@/lib/sendwia/client'

export async function POST(req: Request) {
  try {
    const formData = await req.formData()
    // Supports both 'files' (multiple) and 'file' (single)
    let files = formData.getAll('files') as File[]
    if (files.length === 0) {
      const single = formData.get('file') as File | null
      if (single) files = [single]
    }

    if (files.length === 0) {
      return NextResponse.json({ error: 'Tidak ada file foto yang diunggah' }, { status: 400 })
    }

    const uploaded: Array<{ url: string; filename: string; originalName: string; size: number }> = []

    for (const file of files) {
      if (!file || typeof file.arrayBuffer !== 'function') continue

      if (file.size > MAX_IMAGE_BYTES) {
        return NextResponse.json(
          { error: `Ukuran foto "${file.name}" melebihi batas WhatsApp (5 MB)` },
          { status: 400 },
        )
      }

      const buffer = Buffer.from(await file.arrayBuffer())
      const mime = imageMimeType(buffer)
      if (!mime || !WHATSAPP_IMAGE_TYPES.includes(mime)) {
        return NextResponse.json(
          { error: `File "${file.name}" bukan format gambar yang didukung WhatsApp (gunakan JPG atau PNG)` },
          { status: 400 },
        )
      }

      const ext = mime === 'image/png' ? '.png' : '.jpg'
      const safeBasename = path.basename(file.name, path.extname(file.name)).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 30)
      const filename = `promo-${Date.now()}-${randomUUID().slice(0, 8)}-${safeBasename}${ext}`

      saveUploadedFile(filename, buffer)

      uploaded.push({
        url: `/api/media/uploads/${filename}`,
        filename,
        originalName: file.name,
        size: file.size,
      })
    }

    return NextResponse.json({ files: uploaded }, { status: 201 })
  } catch (err) {
    console.error('Upload error:', err)
    return NextResponse.json({ error: 'Gagal mengunggah foto' }, { status: 500 })
  }
}
