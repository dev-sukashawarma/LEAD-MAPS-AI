import { NextResponse } from 'next/server'
import path from 'node:path'
import { getUploadedFile, imageMimeType } from '@/lib/media/store'

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ filename: string }> },
) {
  const { filename } = await params
  if (!filename) return new NextResponse('Not found', { status: 404 })

  const cleanName = path.basename(filename)
  const buffer = getUploadedFile(cleanName)
  if (!buffer) return new NextResponse('Image not found', { status: 404 })

  const mime = imageMimeType(buffer) || 'application/octet-stream'

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  })
}
