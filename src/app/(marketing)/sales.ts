/** What is sold on bot24jam.com: shared by the landing page and the checkout. */

/** Seller's WhatsApp (international format, digits only, e.g. 6281234567890). Orders from /checkout go here. */
export const SELLER_WHATSAPP = ''

export const PRODUCT = {
  name: 'Bot Pencari Buyer',
  edition: 'Lisensi Lifetime · Aplikasi Windows',
  price: 99_000,
  normalPrice: 299_000,
}

export const PRODUCT_FEATURES = [
  'Cari lead di Google Maps per negara, kota & kecamatan',
  'Format nomor telepon dicek & dirapikan otomatis',
  'WhatsApp resmi (Meta) lewat akun SendWia-mu',
  'Bot AI auto-reply WhatsApp & Email 24/7',
  'Kirim foto produk & promo otomatis saat diminta',
  'Notifikasi Telegram instan saat prospek siap closing',
  'Ekspor database lead ke CSV kapan saja',
  'Kontrol penuh & data lead milikmu (BYOK)',
]

/** "Rp 99.000" */
export const rupiah = (n: number) => `Rp ${n.toLocaleString('id-ID')}`

export const discountPercent = Math.round((1 - PRODUCT.price / PRODUCT.normalPrice) * 100)
