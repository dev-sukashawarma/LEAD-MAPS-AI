/**
 * How to get WhatsApp going with an official (Meta) number through SendWia. Shown on the landing page
 * and in the guide, so both always tell the same story.
 */
export const SENDWIA_APP_URL = 'https://app.sendwia.com'

export const OFFICIAL_INTRO =
  'WhatsApp di bot ini memakai nomor Official (Meta) lewat SendWia, jalur WhatsApp Business yang resmi. Nomor Official tidak perlu dipanaskan dulu, tapi ada aturannya: pesan pertama harus memakai template yang sudah disetujui Meta, dan penerimanya harus sudah setuju dihubungi.'

export const OFFICIAL_STEPS: { title: string; body: string }[] = [
  {
    title: 'Buat akun SendWia',
    body: 'Daftar di app.sendwia.com dan pilih paket yang mencakup akses REST API. Akun, paket, dan saldonya milikmu sendiri, terpisah dari harga Bot Pencari Buyer.',
  },
  {
    title: 'Hubungkan nomor Official (Meta)',
    body: 'Di SendWia, hubungkan nomor bisnismu sebagai nomor Official (Meta) dan atur pembayaran pesannya. Nomor Unofficial di SendWia tidak dipakai oleh bot ini.',
  },
  {
    title: 'Buat template, tunggu persetujuan',
    body: 'Tulis pesan pembuka di menu Templates di SendWia. Bagian yang berbeda untuk tiap lead, seperti nama atau kota, dibuat sebagai variabel. Template baru bisa dipakai setelah disetujui Meta.',
  },
  {
    title: 'Tempel API key di aplikasi',
    body: 'Di SendWia, buka Developer → API Keys, buat kunci Mode Live, dan pilih semua device akun. Tempel di WhatsApp AI → Kelola nomor; nomor Official-mu muncul sendiri di sana.',
  },
  {
    title: 'Mulai dari yang sudah setuju dihubungi',
    body: 'Kirim dulu ke orang yang sudah setuju menerima pesan WhatsApp darimu, dalam jumlah kecil. Kalau banyak yang memblokir atau melaporkan, Meta membatasi nomormu.',
  },
]

export const OFFICIAL_COST =
  'Pesan WhatsApp berbayar. Biayanya mengikuti tarif Meta dan ditagih lewat akun SendWia-mu atau langsung oleh Meta, tidak termasuk harga aplikasi. Cek tarif dan paket terbaru di SendWia.'

export const OFFICIAL_LIMIT =
  'Nomor baru biasanya mulai dari batas 250 orang per hari sebelum bisnisnya diverifikasi Meta.'
