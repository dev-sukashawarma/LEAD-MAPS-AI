import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** Largest photo kept for the AI to read; bigger files are skipped. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024

/** Maximum uploaded file size (10 MB). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

/** Where photos from leads wait until the AI has read them: next to the WhatsApp session (the Docker volume). */
export function mediaDir(): string {
  if (process.env.MEDIA_DIR) return process.env.MEDIA_DIR
  const session = process.env.WA_SESSION_DIR || path.join(process.cwd(), 'data', 'wa-session')
  return path.join(path.dirname(session), 'media')
}

/** Where promotional and product photos uploaded by the user are stored. */
export function uploadsDir(): string {
  if (process.env.UPLOADS_DIR) return process.env.UPLOADS_DIR
  const session = process.env.WA_SESSION_DIR || path.join(process.cwd(), 'data', 'wa-session')
  return path.join(path.dirname(session), 'uploads')
}

const fileFor = (dir: string, waMessageId: string) => path.join(dir, `${waMessageId.replace(/[^A-Za-z0-9_-]/g, '')}.img`)

export function saveImage(waMessageId: string, data: Buffer, dir: string = mediaDir()): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(fileFor(dir, waMessageId), data)
}

/** The saved photo for a message, removed from disk as it is handed over (it is read once). */
export function takeImage(waMessageId: string, dir: string = mediaDir()): Buffer | null {
  const file = fileFor(dir, waMessageId)
  if (!existsSync(file)) return null
  const data = readFileSync(file)
  rmSync(file, { force: true })
  return data
}

/** Saves an uploaded promo/product file to the uploads folder. */
export function saveUploadedFile(filename: string, data: Buffer, dir: string = uploadsDir()): string {
  mkdirSync(dir, { recursive: true })
  const cleanName = path.basename(filename)
  const fullPath = path.join(dir, cleanName)
  writeFileSync(fullPath, data)
  return cleanName
}

/** Reads an uploaded file from disk. Returns null if not found. */
export function getUploadedFile(filename: string, dir: string = uploadsDir()): Buffer | null {
  const cleanName = path.basename(filename)
  const fullPath = path.join(dir, cleanName)
  if (!existsSync(fullPath)) return null
  return readFileSync(fullPath)
}

/** Resolves an image URL or filename to an absolute file path on disk. */
export function resolveImagePath(ref: string): string {
  if (ref.startsWith('/api/media/uploads/')) {
    const filename = path.basename(ref)
    return path.join(uploadsDir(), filename)
  }
  if (!path.isAbsolute(ref)) {
    return path.join(uploadsDir(), path.basename(ref))
  }
  return ref
}

/** JPEG, PNG, WebP or GIF from the file's first bytes; null for anything else. */
export function imageMimeType(data: Buffer): string | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.length >= 4 && data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image/png'
  if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (data.length >= 4 && data.toString('ascii', 0, 4) === 'GIF8') return 'image/gif'
  return null
}
