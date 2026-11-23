/**
 * "Panaskan nomor baru": a fresh WhatsApp number has no history yet, and messaging many people who have
 * not saved it gets it banned quickly. Shown on the landing page and next to the WhatsApp connect card.
 */
export const WARMUP_DAYS = 3

export const WARMUP_INTRO =
  'Nomor yang baru dibuat atau baru dipakai di WhatsApp belum punya riwayat. Kalau langsung dipakai mengirim pesan ke banyak orang yang belum menyimpan nomormu, WhatsApp bisa memblokirnya. Panaskan dulu minimal 3 hari sebelum menyambungkannya ke bot.'

export const WARMUP_STEPS: { title: string; body: string }[] = [
  {
    title: 'Hari 1: lengkapi profil',
    body: 'Pasang foto, nama, dan info (lebih baik pakai WhatsApp Business dan isi profil bisnisnya). Simpan nomor beberapa teman atau keluarga, dan minta mereka menyimpan nomormu juga.',
  },
  {
    title: 'Hari 1–3: chat aktif dua arah',
    body: 'Setiap hari ngobrol dengan 5–10 orang yang kamu kenal: kirim dan balas pesan, voice note, foto, atau stiker, dan pastikan mereka membalas. Boleh juga ikut 1–2 grup dan sesekali menulis di sana.',
  },
  {
    title: 'Pasang status sekali sehari',
    body: 'Status atau story membuat nomor terlihat dipakai orang sungguhan, bukan mesin.',
  },
  {
    title: 'Jangan kirim massal dulu',
    body: 'Selama pemanasan, hindari mengirim pesan yang sama berulang, banyak link, atau pesan ke nomor yang tidak kamu kenal.',
  },
  {
    title: 'Setelah 3 hari: mulai pelan',
    body: 'Sambungkan ke Bot Pencari Buyer dan mulai dari batas harian kecil (10–20 pesan per hari, atur di Pengaturan), lalu naikkan sedikit demi sedikit setiap beberapa hari.',
  },
]

export const WARMUP_TIP = 'Nomor lama yang sudah aktif bertahun-tahun paling aman. Jangan pakai nomor pribadi utamamu.'
