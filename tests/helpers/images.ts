/** The first bytes of each image type, enough for the app to recognise it. */
export const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
export const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
export const WEBP = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1')
export const GIF = Buffer.from('GIF89a', 'latin1')
