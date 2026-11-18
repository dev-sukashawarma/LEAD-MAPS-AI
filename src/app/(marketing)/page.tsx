import type { Metadata } from 'next'
import { Instrument_Serif, JetBrains_Mono } from 'next/font/google'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { getCurrentUser } from '@/lib/auth/current-user'
import { ChatDemo, CountUp, LeadTicker, RevealObserver } from './interactive'
import { Globe } from './globe'
import './landing.css'

export const metadata: Metadata = {
  title: 'LeadMap-AI — Temukan lead dari peta, biarkan AI yang menyapa',
  description:
    'Cari ribuan bisnis dari Google Maps per negara, kota, sampai kecamatan. Simpan lead, lalu biarkan AI menyapa dan membalas lewat WhatsApp dan Email — 24 jam.',
}

const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--font-serif' })
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono' })

const CATEGORIES = [
  'Kafe & roastery',
  'Bengkel mobil',
  'Klinik gigi',
  'Hotel & villa',
  'Toko bangunan',
  'Salon & spa',
  'Charcoal supplier',
  'Restoran',
  'Distributor',
  'Laundry',
  'Properti',
  'Investor',
  'Apotek',
  'Gym & fitness',
]

const STEPS = [
  {
    n: '01',
    title: 'Cari di peta',
    body: 'Ketik kata kunci, pilih negara — kota dan kecamatan opsional. LeadMap menyapu kota demi kota sampai kuota terpenuhi, tanpa kamu atur radius.',
    meta: 'kata kunci · negara · kota · kecamatan',
  },
  {
    n: '02',
    title: 'Simpan & perkaya',
    body: 'Pilih lead yang relevan. Nomor telepon dinormalisasi, website dibaca untuk profil bisnis, dan pencarian investor dicek keasliannya.',
    meta: 'telepon · website · profil · verifikasi',
  },
  {
    n: '03',
    title: 'AI yang menyapa',
    body: 'Pesan pembuka terkirim dengan tempo aman, lalu AI membalas setiap jawaban di WhatsApp dan Email — dan follow-up otomatis bila sepi.',
    meta: 'opener · balasan AI · follow-up',
  },
]

const CONTROLS = [
  ['Batas harian & jeda per nomor', 'Tempo kirim yang manusiawi, ribuan opener tetap jalan 24 jam.'],
  ['Jam kirim sesuai zona waktu lead', 'Atau buka 24 jam penuh — kamu yang pilih.'],
  ['Saklar utama AI', 'Satu klik menghentikan semua pengiriman AI seketika.'],
  ['Ambil alih kapan saja', 'Ubah percakapan ke mode manual dan balas sendiri.'],
  ['Permintaan STOP dihormati', 'Lead yang menolak tidak akan dihubungi lagi.'],
  ['Login terpisah per tim', 'Setiap akun punya data, lead, dan kampanyenya sendiri.'],
]

const FAQ = [
  [
    'Dari mana data lead diambil?',
    'Dari Google Maps lewat Places API resmi. Kamu menentukan kata kunci, negara, lalu opsional kota atau kecamatan; LeadMap menyapu kota-kota terbesar secara berurutan sampai jumlah hasil yang kamu minta tercapai.',
  ],
  [
    'Berapa banyak lead per pencarian?',
    'Hingga 500 lead unik per pencarian, dengan nama, alamat, kategori, kota, dan nomor telepon. Hasil duplikat otomatis disaring.',
  ],
  [
    'Bisakah memakai beberapa nomor WhatsApp?',
    'Bisa. Hubungkan beberapa nomor lewat QR atau kode pairing. Tiap nomor punya batas hariannya sendiri, dan AI hanya membalas percakapan yang dibuka oleh nomor tersebut.',
  ],
  [
    'Apakah AI bisa kirim foto produk?',
    'Bisa. Unggah foto produk dan promo sekali, lalu AI mengirimkannya ketika lead memintanya di tengah percakapan.',
  ],
  [
    'Bagaimana kalau ada lead yang serius?',
    'Saat lead terlihat hangat atau butuh manusia, notifikasi Telegram dikirim ke satu atau beberapa anggota tim. Ambil alih percakapan, dan AI berhenti di chat itu.',
  ],
  [
    'Apakah bisa lewat email juga?',
    'Ya. Hubungkan Gmail (OAuth) atau akun IMAP/SMTP, lalu Email AI mengirim pembuka dan membalas utas email seperti di WhatsApp.',
  ],
]

function Section({ id, className = '', children }: { id?: string; className?: string; children: ReactNode }) {
  return (
    <section id={id} className={`relative mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-10 ${className}`}>
      {children}
    </section>
  )
}

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="lp-mono flex items-center gap-3 text-[11px] tracking-[0.25em] text-(--gold) uppercase">
      <span className="h-px w-8 bg-(--gold)/60" />
      {children}
    </p>
  )
}

function Pin({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" className={className} aria-hidden="true">
      <path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21Z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </svg>
  )
}

function Arrow() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}

function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5 text-lg font-bold tracking-tight">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-(--gold) text-[#1a1408]">
        <Pin />
      </span>
      <span>
        LeadMap<span className="text-(--gold)">-AI</span>
      </span>
    </Link>
  )
}

export default async function LandingPage() {
  // Logged-in visitors go straight to their dashboard from every call to action.
  const loggedIn = (await getCurrentUser()) !== null
  const appHref = loggedIn ? '/dashboard' : '/login'
  return (
    <div className={`lp-root lp-grain ${serif.variable} ${mono.variable} min-h-screen`}>
      <RevealObserver />

      {/* ---------- Nav ---------- */}
      <header className="sticky top-0 z-50 border-b border-(--line) bg-(--ink)/75 backdrop-blur-xl">
        <nav className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6 lg:px-10">
          <Logo />
          <div className="hidden items-center gap-8 text-sm text-(--muted) md:flex">
            <a href="#cara-kerja" className="transition hover:text-(--text)">Cara kerja</a>
            <a href="#fitur" className="transition hover:text-(--text)">Fitur</a>
            <a href="#kendali" className="transition hover:text-(--text)">Kendali</a>
            <a href="#faq" className="transition hover:text-(--text)">FAQ</a>
          </div>
          <Link href={appHref} className="lp-btn lp-btn-gold !px-5 !py-2.5 text-sm">
            {loggedIn ? 'Dashboard' : 'Masuk'} <Arrow />
          </Link>
        </nav>
      </header>

      <main>
        {/* ---------- Hero ---------- */}
        <div className="relative">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_75%_30%,rgba(211,176,108,0.16),transparent_70%),radial-gradient(40%_40%_at_0%_100%,rgba(140,106,48,0.18),transparent_70%)]"
          />
          {/* On desktop the hero fills exactly one screen under the nav; sizes follow the viewport height. */}
          <Section className="grid items-center gap-16 pt-14 pb-20 lg:h-[calc(100svh-4.6rem)] lg:min-h-[36rem] lg:grid-cols-[1.15fr_1fr] lg:gap-8 lg:py-[4vh]">
            <div className="relative z-10">
              <p className="lp-rise lp-mono mb-7 inline-flex items-center gap-2 rounded-full border border-(--line-strong) bg-(--ink-2) px-3.5 py-1.5 text-[11px] lg:mb-[3vh] tracking-wider text-(--muted)">
                <span className="text-(--gold-hi)">6°12′S 106°50′E</span> · Google Maps × WhatsApp × AI
              </p>
              <h1
                className="lp-rise text-[2.75rem] leading-[0.98] font-extrabold tracking-[-0.035em] sm:text-6xl lg:text-[clamp(3rem,8.6vh,5.4rem)]"
                style={{ ['--d' as string]: '80ms' }}
              >
                Peta penuh
                <br />
                calon pembeli.
                <br />
                <span className="lp-serif lp-gold-text text-[1.12em] font-normal tracking-[-0.02em] italic">
                  AI yang menyapa duluan.
                </span>
              </h1>
              <p
                className="lp-rise mt-8 max-w-xl text-base leading-relaxed text-(--muted) sm:text-lg lg:mt-[3vh] lg:text-[clamp(0.95rem,2.1vh,1.125rem)]"
                style={{ ['--d' as string]: '180ms' }}
              >
                LeadMap-AI menyapu Google Maps kota demi kota untuk menemukan bisnis yang kamu cari, lalu
                mengirim pesan pembuka dan membalas setiap jawaban lewat WhatsApp dan Email —{' '}
                <span className="text-(--text)">siang dan malam, tanpa kamu pegang HP.</span>
              </p>
              <div className="lp-rise mt-10 flex flex-wrap gap-3 lg:mt-[4vh]" style={{ ['--d' as string]: '280ms' }}>
                <Link href={appHref} className="lp-btn lp-btn-gold">
                  Mulai cari lead <Arrow />
                </Link>
                <a href="#cara-kerja" className="lp-btn lp-btn-ghost">
                  Lihat cara kerjanya
                </a>
              </div>
              <dl
                className="lp-rise mt-14 grid max-w-lg grid-cols-3 gap-6 border-t border-(--line) pt-6 lg:mt-[5vh] lg:pt-[2.5vh]"
                style={{ ['--d' as string]: '380ms' }}
              >
                {[
                  ['500', 'lead / pencarian'],
                  ['24/7', 'opener & balasan'],
                  ['2', 'kanal: WA + Email'],
                ].map(([v, l]) => (
                  <div key={l}>
                    <dt className="lp-serif text-3xl text-(--gold-hi) sm:text-4xl">{v}</dt>
                    <dd className="mt-1 text-xs text-(--muted)">{l}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="lp-rise relative mx-auto w-full max-w-[34rem] px-2 sm:px-8 lg:max-w-[min(34rem,62vh)]" style={{ ['--d' as string]: '200ms' }}>
              <div className="relative">
                <div className="lp-globe-halo" aria-hidden="true" />
                <div className="lp-orbit" aria-hidden="true" />
                <Globe />
              </div>
              <LeadTicker />
            </div>
          </Section>
        </div>

        {/* ---------- Marquee ---------- */}
        <div className="lp-marquee border-y border-(--line) bg-(--ink-2) py-5" aria-label="Contoh kategori bisnis">
          <div className="lp-marquee-track">
            {[0, 1].map((dup) => (
              <ul key={dup} className="flex shrink-0 items-center" aria-hidden={dup === 1}>
                {CATEGORIES.map((c) => (
                  <li key={c} className="flex items-center gap-6 pr-6 text-lg whitespace-nowrap text-(--muted) sm:text-xl">
                    <span className="lp-serif italic">{c}</span>
                    <Pin className="text-(--gold)/70" />
                  </li>
                ))}
              </ul>
            ))}
          </div>
        </div>

        {/* ---------- How it works ---------- */}
        <Section id="cara-kerja" className="scroll-mt-20 py-28 lg:py-40">
          <div className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr] lg:items-end">
            <div data-reveal>
              <Eyebrow>Cara kerja</Eyebrow>
              <h2 className="mt-5 text-4xl leading-[1.02] font-extrabold tracking-[-0.03em] sm:text-6xl">
                Dari titik di peta
                <br />
                ke <span className="lp-serif font-normal text-(--gold-hi) italic">percakapan</span>.
              </h2>
            </div>
            <p data-reveal className="max-w-md text-(--muted) lg:justify-self-end" style={{ ['--d' as string]: '120ms' }}>
              Tiga langkah. Kamu cukup menentukan siapa yang dicari — sisanya dikerjakan worker di belakang layar
              tanpa henti.
            </p>
          </div>

          <ol className="mt-16 grid gap-px overflow-hidden rounded-[28px] border border-(--line) bg-(--line) md:grid-cols-3">
            {STEPS.map((s, k) => (
              <li
                key={s.n}
                data-reveal
                style={{ ['--d' as string]: `${k * 120}ms` }}
                className="group relative bg-(--ink-2) p-8 transition-colors duration-500 hover:bg-(--ink-3) sm:p-10"
              >
                <span className="lp-serif block text-[7rem] leading-none text-transparent [-webkit-text-stroke:1px_var(--line-strong)] transition-colors duration-500 group-hover:text-(--gold)/20">
                  {s.n}
                </span>
                <h3 className="mt-6 text-2xl font-bold tracking-tight">{s.title}</h3>
                <p className="mt-3 leading-relaxed text-(--muted)">{s.body}</p>
                <p className="lp-mono mt-8 text-[11px] tracking-wider text-(--gold)/80 uppercase">{s.meta}</p>
              </li>
            ))}
          </ol>
        </Section>

        {/* ---------- Features bento ---------- */}
        <Section id="fitur" className="scroll-mt-20 pb-28 lg:pb-40">
          <div data-reveal className="max-w-3xl">
            <Eyebrow>Fitur</Eyebrow>
            <h2 className="mt-5 text-4xl leading-[1.02] font-extrabold tracking-[-0.03em] sm:text-6xl">
              Satu mesin. <span className="lp-serif font-normal text-(--gold-hi) italic">Seluruh corong</span> penjualan.
            </h2>
          </div>

          <div className="mt-16 grid auto-rows-[minmax(0,auto)] gap-4 md:grid-cols-6">
            {/* Lead finder — big */}
            <article data-reveal className="lp-card lp-card-glow overflow-hidden p-8 sm:p-10 md:col-span-4 md:row-span-2">
              <span className="lp-mono text-[11px] tracking-wider text-(--gold) uppercase">Lead Finder</span>
              <h3 className="mt-3 max-w-md text-3xl font-bold tracking-tight sm:text-4xl">
                Sapu satu negara, sampai ke kecamatan.
              </h3>
              <p className="mt-4 max-w-md leading-relaxed text-(--muted)">
                Tanpa kota, LeadMap menyisir 200 kota terbesar berurutan populasi. Pilih kota untuk fokus, atau
                turun ke kecamatan untuk promosi yang benar-benar lokal.
              </p>
              <div className="mt-10 rounded-2xl border border-(--line) bg-(--ink) p-4 sm:p-5">
                <div className="flex flex-wrap gap-2">
                  {[
                    ['Kata kunci', 'coffee roastery'],
                    ['Negara', 'Indonesia'],
                    ['Kota', 'Semua kota'],
                    ['Maks', '500'],
                  ].map(([k, v]) => (
                    <span key={k} className="rounded-xl border border-(--line) bg-(--ink-2) px-3 py-2 text-xs">
                      <span className="text-(--muted)">{k}</span> <span className="ml-1 font-semibold">{v}</span>
                    </span>
                  ))}
                </div>
                <div className="mt-5 space-y-2.5">
                  {[
                    ['Jakarta', 100],
                    ['Surabaya', 100],
                    ['Bandung', 100],
                    ['Medan', 64],
                    ['Semarang', 18],
                  ].map(([city, pct], k) => (
                    <div key={city} className="flex items-center gap-3 text-xs">
                      <span className="lp-mono w-20 shrink-0 text-(--muted)">{city}</span>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
                        <span
                          className="anim-grow-right block h-full rounded-full bg-gradient-to-r from-(--gold-deep) to-(--gold-hi)"
                          style={{ width: `${pct}%`, animationDelay: `${k * 140}ms` }}
                        />
                      </span>
                      <span className="lp-mono w-10 text-right text-(--gold-hi)">{pct}%</span>
                    </div>
                  ))}
                </div>
              </div>
            </article>

            <article data-reveal style={{ ['--d' as string]: '100ms' }} className="lp-card p-8 md:col-span-2">
              <span className="lp-mono text-[11px] tracking-wider text-(--gold) uppercase">WhatsApp AI</span>
              <h3 className="mt-3 text-xl font-bold">Banyak nomor, satu inbox.</h3>
              <p className="mt-2 text-sm leading-relaxed text-(--muted)">
                Tautkan nomor lewat QR atau kode pairing. Setiap nomor punya kuota sendiri, AI membalas dari nomor
                yang membuka chat.
              </p>
              <div className="mt-6 flex -space-x-2">
                {['+62 812', '+62 857', '+62 821', '+1 415'].map((n) => (
                  <span key={n} className="lp-mono rounded-full border border-(--line-strong) bg-(--ink) px-2.5 py-1 text-[10px] text-(--gold-hi)">
                    {n}
                  </span>
                ))}
              </div>
            </article>

            <article data-reveal style={{ ['--d' as string]: '180ms' }} className="lp-card p-8 md:col-span-2">
              <span className="lp-mono text-[11px] tracking-wider text-(--gold) uppercase">Email AI</span>
              <h3 className="mt-3 text-xl font-bold">Inbox yang membalas sendiri.</h3>
              <p className="mt-2 text-sm leading-relaxed text-(--muted)">
                Hubungkan Gmail atau IMAP. Pembuka dikirim, balasan dibaca, utas dijawab — kutipan lama dibersihkan
                otomatis.
              </p>
            </article>

            {[
              ['Follow-up otomatis', 'Chat yang tak dibalas atau menggantung disapa ulang di latar belakang.', '↻'],
              ['Kirim foto promo', 'Unggah sekali; AI mengirim foto produk saat lead memintanya.', '▣'],
              ['Notifikasi Telegram', 'Lead hangat? Tim kamu dikabari seketika untuk ambil alih.', '◎'],
            ].map(([t, b, g], k) => (
              <article
                key={t}
                data-reveal
                style={{ ['--d' as string]: `${k * 90}ms` }}
                className="lp-card flex flex-col p-8 md:col-span-2"
              >
                <span className="lp-serif text-4xl text-(--gold)">{g}</span>
                <h3 className="mt-6 text-xl font-bold">{t}</h3>
                <p className="mt-2 text-sm leading-relaxed text-(--muted)">{b}</p>
              </article>
            ))}

            <article data-reveal className="lp-card p-8 md:col-span-3">
              <span className="lp-mono text-[11px] tracking-wider text-(--gold) uppercase">Pencarian investor</span>
              <h3 className="mt-3 text-xl font-bold">Investor terverifikasi tampil paling atas.</h3>
              <p className="mt-2 text-sm leading-relaxed text-(--muted)">
                Hasil pencarian investor dicek apakah benar-benar investor, lalu diurutkan supaya yang asli kamu
                hubungi lebih dulu.
              </p>
            </article>
            <article data-reveal style={{ ['--d' as string]: '100ms' }} className="lp-card p-8 md:col-span-3">
              <span className="lp-mono text-[11px] tracking-wider text-(--gold) uppercase">Dashboard & ekspor</span>
              <h3 className="mt-3 text-xl font-bold">Lihat corongnya bergerak.</h3>
              <p className="mt-2 text-sm leading-relaxed text-(--muted)">
                Grafik aktivitas dan status lead real-time. Ekspor ke CSV kapan pun untuk CRM atau tim sales.
              </p>
            </article>
          </div>
        </Section>

        {/* ---------- Chat demo ---------- */}
        <div className="relative border-y border-(--line) bg-(--ink-2)">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(50%_60%_at_80%_50%,rgba(211,176,108,0.14),transparent_70%)]"
          />
          <Section className="grid items-center gap-16 py-28 lg:grid-cols-2 lg:py-36">
            <div data-reveal>
              <Eyebrow>Lihat AI bekerja</Eyebrow>
              <h2 className="mt-5 text-4xl leading-[1.02] font-extrabold tracking-[-0.03em] sm:text-6xl">
                Tahu kapan bicara.
                <br />
                <span className="lp-serif font-normal text-(--gold-hi) italic">Tahu kapan memanggilmu.</span>
              </h2>
              <p className="mt-6 max-w-lg leading-relaxed text-(--muted)">
                AI membaca info produk yang kamu tulis, menjawab harga dan pengiriman, mengirim foto saat diminta,
                dan mengabarimu begitu lead siap closing. Bot salam otomatis dikenali, pesan sistem WhatsApp
                diabaikan.
              </p>
              <ul className="mt-10 space-y-4">
                {[
                  'Menjawab sesuai info produk & instruksi kampanye',
                  'Mengirim foto produk dan promo saat diminta',
                  'Menyerahkan chat ke manusia di saat yang tepat',
                ].map((t) => (
                  <li key={t} className="flex items-start gap-3">
                    <span className="mt-1 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-(--gold) text-[11px] font-black text-[#1a1408]">
                      ✓
                    </span>
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div data-reveal style={{ ['--d' as string]: '150ms' }} className="lp-float">
              <p className="sr-only">
                Contoh percakapan: AI menyapa sebuah kafe, menjawab harga, mengirim foto produk, menawarkan
                penawaran resmi, lalu mengirim notifikasi Telegram ke tim.
              </p>
              <ChatDemo />
            </div>
          </Section>
        </div>

        {/* ---------- Stats ---------- */}
        <Section className="py-24">
          <div className="grid gap-px overflow-hidden rounded-[28px] border border-(--line) bg-(--line) sm:grid-cols-2 lg:grid-cols-4">
            {[
              { to: 500, suffix: '', label: 'Lead unik per pencarian' },
              { to: 200, suffix: '', label: 'Kota disapu per negara' },
              { to: 24, suffix: ' jam', label: 'Opener & balasan berjalan nonstop' },
              { to: 100, suffix: '%', label: 'Permintaan STOP dihormati' },
            ].map((s, k) => (
              <div key={s.label} data-reveal style={{ ['--d' as string]: `${k * 90}ms` }} className="bg-(--ink) p-8 sm:p-10">
                <p className="lp-serif text-6xl text-(--gold-hi) tabular-nums">
                  <CountUp to={s.to} suffix={s.suffix} />
                </p>
                <p className="mt-3 text-sm text-(--muted)">{s.label}</p>
              </div>
            ))}
          </div>
        </Section>

        {/* ---------- Controls ---------- */}
        <Section id="kendali" className="scroll-mt-20 pb-28 lg:pb-40">
          <div className="grid gap-14 lg:grid-cols-[0.8fr_1.2fr]">
            <div data-reveal className="lg:sticky lg:top-28 lg:self-start">
              <Eyebrow>Kendali penuh</Eyebrow>
              <h2 className="mt-5 text-4xl leading-[1.02] font-extrabold tracking-[-0.03em] sm:text-5xl">
                Otomatis,
                <br />
                <span className="lp-serif font-normal text-(--gold-hi) italic">bukan liar.</span>
              </h2>
              <p className="mt-6 max-w-sm leading-relaxed text-(--muted)">
                Setiap pesan berjalan dalam batas yang kamu tetapkan. Kamu selalu bisa menekan rem.
              </p>
            </div>
            <ul className="divide-y divide-(--line) border-y border-(--line)">
              {CONTROLS.map(([t, b], k) => (
                <li
                  key={t}
                  data-reveal
                  style={{ ['--d' as string]: `${k * 70}ms` }}
                  className="group flex items-center gap-6 py-6"
                >
                  <span className="lp-mono w-8 shrink-0 text-xs text-(--gold)/70">0{k + 1}</span>
                  <div className="flex-1">
                    <h3 className="text-lg font-bold transition group-hover:text-(--gold-hi)">{t}</h3>
                    <p className="mt-1 text-sm text-(--muted)">{b}</p>
                  </div>
                  <span
                    aria-hidden="true"
                    className="relative h-6 w-11 shrink-0 rounded-full bg-(--gold) shadow-[0_0_20px_-4px_rgba(211,176,108,0.8)]"
                  >
                    <span className="absolute top-1 right-1 h-4 w-4 rounded-full bg-[#1a1408]" />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Section>

        {/* ---------- FAQ ---------- */}
        <Section id="faq" className="scroll-mt-20 pb-28 lg:pb-40">
          <div data-reveal className="text-center">
            <div className="flex justify-center">
              <Eyebrow>Pertanyaan</Eyebrow>
            </div>
            <h2 className="mt-5 text-4xl font-extrabold tracking-[-0.03em] sm:text-5xl">
              Yang sering <span className="lp-serif font-normal text-(--gold-hi) italic">ditanyakan</span>.
            </h2>
          </div>
          <div className="mx-auto mt-14 max-w-3xl space-y-3">
            {FAQ.map(([q, a], k) => (
              <details
                key={q}
                data-reveal
                style={{ ['--d' as string]: `${k * 60}ms` }}
                className="lp-faq lp-card !rounded-2xl px-6 hover:!translate-y-0"
              >
                <summary className="flex items-center justify-between gap-6 py-5 text-base font-semibold sm:text-lg">
                  {q}
                  <span className="lp-faq-plus grid h-8 w-8 shrink-0 place-items-center rounded-full border border-(--line-strong) text-(--gold-hi) transition-transform duration-300">
                    +
                  </span>
                </summary>
                <p className="pb-6 leading-relaxed text-(--muted)">{a}</p>
              </details>
            ))}
          </div>
        </Section>

        {/* ---------- Final CTA ---------- */}
        <Section className="pb-24">
          <div
            data-reveal
            className="relative overflow-hidden rounded-[36px] border border-(--line-strong) bg-[radial-gradient(80%_120%_at_50%_120%,rgba(211,176,108,0.35),transparent_60%),var(--ink-2)] px-6 py-20 text-center sm:px-12 sm:py-28"
          >
            {/* The Earth rises from the bottom edge like a horizon. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-[58%] left-1/2 w-[52rem] max-w-[160%] -translate-x-1/2 opacity-70"
            >
              <Globe lite />
            </div>
            <div className="relative">
              <h2 className="mx-auto max-w-4xl text-4xl leading-[1] font-extrabold tracking-[-0.035em] sm:text-7xl">
                Calon pembelimu sudah ada di peta.
                <br />
                <span className="lp-serif lp-gold-text font-normal italic">Saatnya disapa.</span>
              </h2>
              <p className="mx-auto mt-6 max-w-lg text-(--muted)">
                Masuk, ketik kata kunci pertama, dan lihat lead mengalir masuk dalam hitungan menit.
              </p>
              <div className="mt-10 flex flex-wrap justify-center gap-3">
                <Link href={appHref} className="lp-btn lp-btn-gold">
                  {loggedIn ? 'Buka dashboard' : 'Masuk ke LeadMap-AI'} <Arrow />
                </Link>
                <a href="#fitur" className="lp-btn lp-btn-ghost">
                  Jelajahi fitur
                </a>
              </div>
            </div>
          </div>
        </Section>
      </main>

      <footer className="border-t border-(--line)">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 py-8 text-sm text-(--muted) sm:flex-row sm:px-6 lg:px-10">
          <Logo />
          <p className="lp-mono text-xs">© {new Date().getFullYear()} LeadMap-AI · Dibuat untuk tim sales yang tak mau menunggu.</p>
          <Link href="/privacy" className="transition hover:text-(--text)">
            Kebijakan privasi
          </Link>
        </div>
      </footer>
    </div>
  )
}
