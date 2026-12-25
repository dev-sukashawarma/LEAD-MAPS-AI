/** Browser side of photo uploads: WhatsApp takes only JPG and PNG up to 5 MB, so other formats become JPEG here. */

const SMALL_ENOUGH = 250 * 1024

/** Looks at the first bytes: photos saved from the web are often WebP files named .jpg. */
async function isJpegOrPng(file: File): Promise<boolean> {
  const b = new Uint8Array(await file.slice(0, 4).arrayBuffer())
  return (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('unreadable image'))
    }
    img.src = url
  })
}

/** The photo as a JPEG of at most `maxDim` pixels; null when the browser cannot read or convert it. */
async function toJpeg(file: File, maxDim: number, quality: number): Promise<File | null> {
  const img = await loadImage(file).catch(() => null)
  if (!img) return null
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.width * scale))
  canvas.height = Math.max(1, Math.round(img.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  // JPEG has no transparency; without this, see-through parts turn black.
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
  return blob && new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' })
}

/** Shrinks big photos, and turns anything that is not JPG or PNG into JPEG whatever its size. */
export async function compressImage(file: File, maxDim = 1600, quality = 0.85): Promise<File> {
  const accepted = await isJpegOrPng(file)
  if (accepted && file.size <= SMALL_ENOUGH) return file
  const jpeg = await toJpeg(file, maxDim, quality)
  if (accepted) return jpeg && jpeg.size < file.size ? jpeg : file
  if (!jpeg) throw new Error(`Foto "${file.name}" tidak bisa dibaca. Pakai JPG atau PNG.`)
  return jpeg
}

/** Compresses and uploads one photo; returns its address in this app. Throws with a readable message. */
export async function uploadImage(file: File): Promise<string> {
  const formData = new FormData()
  formData.append('file', await compressImage(file))
  const res = await fetch('/api/upload', { method: 'POST', body: formData })
  const data = (await res.json().catch(() => ({}))) as { files?: { url: string }[]; error?: string }
  const url = data.files?.[0]?.url
  if (!res.ok || !url) throw new Error(data.error ?? `Upload "${file.name}" gagal (kode ${res.status})`)
  return url
}
