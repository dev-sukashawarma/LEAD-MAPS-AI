import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** Largest photo WhatsApp takes, and the largest one downloaded for the AI to read. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024

/** Where promotional and product photos uploaded by the user are stored: next to the database (the Docker volume). */
export function uploadsDir(): string {
  if (process.env.UPLOADS_DIR) return process.env.UPLOADS_DIR
  return path.resolve(/*turbopackIgnore: true*/ path.dirname(process.env.DATABASE_PATH ?? './data/leadmap.db'), 'uploads')
}

/** Saves an uploaded promo/product file to the uploads folder. */
export function saveUploadedFile(filename: string, data: Buffer, dir: string = uploadsDir()): string {
  mkdirSync(dir, { recursive: true })
  const cleanName = path.basename(filename)
  writeFileSync(path.join(dir, cleanName), data)
  return cleanName
}

/** Path of an uploaded file, from its /api/media/uploads/ address or its name; never outside the uploads folder. */
export function uploadedFilePath(ref: string, dir: string = uploadsDir()): string {
  return path.join(dir, path.basename(ref))
}

/** Reads an uploaded file from disk. Returns null if not found. */
export function getUploadedFile(filename: string, dir: string = uploadsDir()): Buffer | null {
  const fullPath = uploadedFilePath(filename, dir)
  if (!existsSync(fullPath)) return null
  return readFileSync(fullPath)
}

/** JPEG, PNG, WebP or GIF from the file's first bytes; null for anything else. */
export function imageMimeType(data: Buffer): string | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.length >= 4 && data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image/png'
  if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (data.length >= 4 && data.toString('ascii', 0, 4) === 'GIF8') return 'image/gif'
  return null
}
