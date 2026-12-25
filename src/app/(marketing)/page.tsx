import type { Metadata } from 'next'
import { Instrument_Serif, JetBrains_Mono } from 'next/font/google'
import { headers } from 'next/headers'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { getCurrentUser } from '@/lib/auth/current-user'
import { ChatDemo, CountUp, LeadTicker, RevealObserver } from './interactive'
import { Globe } from './globe'
import { PRODUCT_FEATURES } from './sales'
import { OFFICIAL_COST, OFFICIAL_INTRO, OFFICIAL_LIMIT, OFFICIAL_STEPS } from '@/lib/whatsapp/official-guide'
import './landing.css'

export const metadata: Metadata = {
  title: 'Bot Pencari Buyer — Robot Pencari Calon Pembeli Otomatis 24 Jam (bot24jam.com)',
  description:
    'Robot yang menyapu Google Maps kota demi kota, merapikan nomor teleponnya, menyapa lewat template WhatsApp resmi, lalu AI membalas prospek 24 jam tanpa nambah orang.',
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
    body: 'Ketik kata kunci bisnis dan wilayah. Bot Pencari Buyer menyapu kota demi kota di Google Maps sampai kuota terpenuhi tanpa perlu atur radius manual.',
    meta: 'kata kunci · negara · kota · kecamatan',
  },
  {
    n: '02',
    title: 'Validasi & saring kontak',
    body: 'Pilih lead yang relevan. Format nomor telepon dicek dan dirapikan, website dibaca untuk merangkum profil bisnis calon pembeli secara otomatis.',
    meta: 'telepon · website · profil',
  },
  {
    n: '03',
    title: 'Bot yang menyapa & membalas',
    body: 'Di WhatsApp, pesan pembuka memakai template yang disetujui Meta, diisi nama dan kota tiap lead. Di Email, AI yang menulisnya. Begitu calon buyer membalas, AI melanjutkan obrolannya.',
    meta: 'template resmi · email AI · balasan AI',
  },
]

const CONTROLS = [
  ['Batas harian & jeda per nomor', 'Pesan pembuka dikirim bertahap. Kamu yang menentukan jumlah per hari dan jedanya.'],
  ['Jam kirim sesuai zona waktu lead', 'Menyesuaikan jam kerja lokal atau buka 24 jam penuh — kamu yang tentukan.'],
  ['Saklar utama AI (Kill Switch)', 'Satu klik menghentikan semua pengiriman dan balasan AI seketika.'],
  ['Ambil alih kapan saja', 'Ubah percakapan ke mode manual langsung dan balas sendiri dari dashboard.'],
  ['Permintaan STOP dihormati', 'Calon prospek yang minta berhenti otomatis tidak akan dihubungi lagi.'],
  ['Kontrol & data 100% milikmu', 'Lead dan riwayat chat tersimpan di sistemmu sendiri. Akun SendWia, Google, dan AI-nya juga atas namamu.'],
]

const FAQ = [
  [
    'Apa itu Bot Pencari Buyer?',
    'Bot Pencari Buyer adalah robot otomatis yang dirancang khusus untuk mencari calon pelanggan di Google Maps, menyaring kontak yang valid, lalu menyapa mereka lewat WhatsApp & Email. Begitu mereka membalas, AI melanjutkan obrolannya selama 24 jam nonstop.',
  ],
  [
    'Dari mana data calon pembeli diambil?',
    'Dari Google Maps lewat Places API resmi. Kamu cukup menentukan kata kunci (misal: "kafe", "distributor"), negara, lalu kota atau kecamatan. Bot akan menyisir data bisnis terlengkap dan terbaru.',
  ],
  [
    'Apakah nomor WhatsApp aman dari blokir?',
    'Bot memakai nomor Official (Meta) lewat SendWia, jadi jalurnya resmi. (Balasan lewat scan QR adalah pilihan tambahan yang tidak resmi dan menambah risiko; bawaannya mati.) Tapi tetap ada aturan: penerima harus sudah setuju dihubungi, dan kalau banyak yang memblokir atau melaporkan pesanmu, Meta bisa membatasi nomormu. Tidak ada yang bisa menjamin nomor bebas dari pembatasan. Yang bisa kamu lakukan: kirim ke orang yang tepat, mulai dari batas harian kecil, dan hormati permintaan berhenti (bot melakukannya otomatis).',
  ],
  [
    'Apa yang saya butuhkan untuk WhatsApp?',
    'Akun SendWia milikmu sendiri dengan nomor Official (Meta), satu template pesan pembuka yang disetujui Meta, dan API key SendWia yang ditempel di aplikasi. Langkahnya ada di bagian "WhatsApp resmi" di atas dan di halaman Panduan.',
  ],
  [
    'Apakah pesan WhatsApp-nya gratis?',
    'Tidak. Pesan WhatsApp ditagih mengikuti tarif Meta, lewat akun SendWia-mu atau langsung oleh Meta, dan SendWia punya biaya paketnya sendiri. Semua itu di luar harga aplikasi. Cek tarif terbarunya di SendWia.',
  ],
  [
    'Apakah AI yang menulis pesan WhatsApp pertama?',
    'Bukan. Meta mewajibkan pesan pertama memakai template yang sudah disetujui, jadi kamu yang menulis template-nya di SendWia dan bot mengisi nama, kota, atau kategori tiap lead. AI mengambil alih setelah lead membalas, dan bisa membalas sampai 24 jam sejak pesan terakhir lead.',
  ],
  [
    'Bagaimana dengan biaya token AI dan Google Maps-nya?',
    'Aplikasi ini menggunakan API key milikmu sendiri (BYOK - Bring Your Own Key). Google memberikan saldo gratis $200 setiap bulan (cukup untuk puluhan ribu pencarian), dan token AI (OpenAI/OpenRouter) sangat murah, hanya beberapa rupiah per chat.',
  ],
  [
    'Apakah AI bisa kirim foto produk atau katalog?',
    'Bisa! Cukup unggah foto produk dan promo di dashboard, bot AI akan otomatis melampirkan foto tersebut saat calon buyer meminta katalog atau contoh produk.',
  ],
  [
    'Berapa harga pembelian Bot Pencari Buyer?',
    'Saat ini ada promo terbatas: dari harga normal Rp 299.000, kamu cukup membayar Rp 99.000 (sekali bayar, akses seumur hidup) tanpa biaya langganan bulanan ke kami. Biaya SendWia dan pesan WhatsApp, Google Maps, serta token AI dibayar terpisah ke penyedianya.',
  ],
  [
    'Bagaimana kalau ada calon pembeli yang serius ingin beli?',
    'Saat buyer tertarik atau mengirim bukti transfer, kamu langsung menerima notifikasi Telegram instan dan status obrolan berubah menjadi "Perlu Dibalas Manusia" agar kamu bisa closing langsung.',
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
      <rect x="3" y="11" width="18" height="10" rx="2" />
      <circle cx="12" cy="5" r="2" />
      <path d="M12 7v4" />
      <line x1="8" y1="16" x2="8" y2="16.01" />
      <line x1="16" y1="16" x2="16.01" y2="16.01" />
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

/** Links to sections and other sites are plain anchors; app pages use client navigation. */
function Cta({ href, className, children }: { href: string; className: string; children: ReactNode }) {
  if (href.startsWith('#')) return <a href={href} className={className}>{children}</a>
  if (/^https?:\/\//.test(href)) {
    return (
      <a href={href} className={className} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    )
  }
  return <Link href={href} className={className}>{children}</Link>
}

/** Sales domains show the landing page without any way into the app (no login). */
const SALES_HOSTS = (process.env.SALES_HOSTS ?? 'bot24jam.com,www.bot24jam.com')
  .split(',')
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean)

async function isSalesHost(): Promise<boolean> {
  const h = await headers()
  // Behind Caddy/Coolify the original domain arrives in x-forwarded-host.
  const host = (h.get('x-forwarded-host') ?? h.get('host') ?? '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '')
  return SALES_HOSTS.includes(host)
}

function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
      <div className="flex flex-col">
        <span className="leading-tight">
          Bot Pencari <span className="lp-gold-text font-bold">Buyer</span>
        </span>
        <span className="text-[10px] font-mono tracking-wider text-(--muted)">bot24jam.com</span>
      </div>
    </Link>
  )
}

export default async function LandingPage() {
  // Logged-in visitors go straight to their dashboard from every call to action.
  const sales = await isSalesHost()
  const loggedIn = !sales && (await getCurrentUser()) !== null
  // On the sales domain every call to action leads to the price, never to /login.
  const appHref = sales ? '#harga' : loggedIn ? '/dashboard' : '/login'
  const buyHref = sales ? '/checkout' : appHref
  return (
    <div className={`lp-root lp-grain ${serif.variable} ${mono.variable} min-h-screen`}>
      <RevealObserver />

      {/* ---------- Nav ---------- */}
      <header className="sticky top-0 z-50 border-b border-(--line) bg-(--ink)/75 backdrop-blur-xl">
        <nav className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6 lg:px-10">
          <Logo />
          <div className="hidden items-center gap-8 text-sm text-(--muted) md:flex">
            <a href="#hero" className="transition hover:text-(--text)">Beranda</a>
            <a href="#cara-kerja" className="transition hover:text-(--text)">Cara kerja</a>
            <a href="#fitur" className="transition hover:text-(--text)">Fitur</a>
            <a href="#kendali" className="transition hover:text-(--text)">Kendali</a>
            <a href="#faq" className="transition hover:text-(--text)">FAQ</a>
            <a href="#harga" className="transition hover:text-(--text)">Harga</a>
            <Link href="/panduan" className="transition hover:text-(--text)">Panduan</Link>
          </div>
          <Cta href={appHref} className="lp-btn lp-btn-gold !px-5 !py-2.5 text-sm">
            {sales ? 'Lihat harga' : loggedIn ? 'Dashboard' : 'Masuk'} <Arrow />
          </Cta>
        </nav>
      </header>

      <main>
        {/* ---------- Hero ---------- */}
        <div id="hero" className="relative scroll-mt-20">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_75%_30%,rgba(211,176,108,0.16),transparent_70%),radial-gradient(40%_40%_at_0%_100%,rgba(140,106,48,0.18),transparent_70%)]"
          />
          {/* On desktop the hero fills exactly one screen under the nav; sizes follow the viewport height. */}
          <Section className="grid items-center gap-16 pt-14 pb-20 lg:h-[calc(100svh-4.6rem)] lg:min-h-[36rem] lg:grid-cols-[1.15fr_1fr] lg:gap-8 lg:py-[4vh]">
            <div className="relative z-10">
              <p className="lp-rise lp-mono mb-7 inline-flex items-center gap-2 rounded-full border border-(--line-strong) bg-(--ink-2) px-3.5 py-1.5 text-[11px] lg:mb-[3vh] tracking-wider text-(--muted)">
                <span className="text-(--gold-hi)">⚡ BOT PENCARI BUYER</span> · bot24jam.com · Google Maps × WA AI
              </p>
              <h1
                className="lp-rise text-[2.75rem] leading-[0.98] font-extrabold tracking-[-0.035em] sm:text-6xl lg:text-[clamp(3rem,8.6vh,5.4rem)]"
                style={{ ['--d' as string]: '80ms' }}
              >
                Bisnis lo jalan 24 jam.
                <br />
                Tanpa nambah orang.
                <br />
                <span className="lp-serif lp-gold-text text-[1.08em] font-normal tracking-[-0.02em] italic">
                  Bot Pencari Buyer otomatis.
                </span>
              </h1>
              <p
                className="lp-rise mt-8 max-w-xl text-base leading-relaxed text-(--muted) sm:text-lg lg:mt-[3vh] lg:text-[clamp(0.95rem,2.1vh,1.125rem)]"
                style={{ ['--d' as string]: '180ms' }}
              >
                Robot AI yang menyapu Google Maps kota demi kota untuk menemukan calon pembeli potensial,
                merapikan nomor teleponnya, lalu mengirim pesan pembuka dan membalas obrolan —{' '}
                <span className="text-(--text)">24 jam nonstop, tanpa kamu pegang HP.</span>
              </p>
              <div className="lp-rise mt-10 flex flex-wrap gap-3 lg:mt-[4vh]" style={{ ['--d' as string]: '280ms' }}>
                <Cta href={appHref} className="lp-btn lp-btn-gold">
                  Mulai cari buyer <Arrow />
                </Cta>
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
                  ['24/7', 'bot standby nonstop'],
                  ['100%', 'data lead milikmu'],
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
                Tanpa kota, Bot Pencari Buyer menyisir 200 kota terbesar berurutan populasi. Pilih kota untuk fokus, atau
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
                Pakai nomor Official (Meta) dari akun SendWia-mu. Setiap nomor punya batas harian sendiri, AI membalas
                dari nomor yang membuka chat.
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
              ['Tak ada chat terlewat', 'Pesan lead yang belum terjawab dicek ulang di latar belakang, lalu dibalas AI selama masih dalam 24 jam.', '↻'],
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
                Contoh percakapan: template pembuka menyapa sebuah kafe, lalu AI menjawab harga, mengirim foto
                produk, menawarkan penawaran resmi, lalu mengirim notifikasi Telegram ke tim.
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

        {/* ---------- WhatsApp setup ---------- */}
        <Section id="whatsapp-resmi" className="scroll-mt-20 pb-28 lg:pb-40">
          <div
            data-reveal
            className="lp-card-glow relative overflow-hidden rounded-[32px] border border-(--gold)/40 p-7 sm:p-12"
          >
            <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-14">
              <div>
                <Eyebrow>Sebelum mulai</Eyebrow>
                <h2 className="mt-5 text-3xl leading-[1.05] font-extrabold tracking-[-0.03em] sm:text-5xl">
                  WhatsApp resmi,
                  <br />
                  <span className="lp-serif font-normal text-(--gold-hi) italic">lewat SendWia.</span>
                </h2>
                <p className="mt-6 leading-relaxed text-(--muted)">{OFFICIAL_INTRO}</p>
                <p className="mt-5 rounded-2xl border border-(--line-strong) bg-(--ink)/60 px-5 py-4 text-sm">
                  💡 {OFFICIAL_COST} {OFFICIAL_LIMIT}
                </p>
              </div>
              <ol className="space-y-4">
                {OFFICIAL_STEPS.map((step, i) => (
                  <li key={step.title} className="flex gap-4 rounded-2xl border border-(--line) bg-(--ink)/50 p-5">
                    <span className="lp-mono grid h-8 w-8 shrink-0 place-items-center rounded-full bg-(--gold) text-xs font-bold text-[#1a1408]">
                      {i + 1}
                    </span>
                    <div>
                      <h3 className="font-bold">{step.title}</h3>
                      <p className="mt-1 text-sm leading-relaxed text-(--muted)">{step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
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
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <line x1="12" y1="5" x2="12" y2="19" />
                      <line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                  </span>
                </summary>
                <p className="pb-6 leading-relaxed text-(--muted)">{a}</p>
              </details>
            ))}
          </div>
        </Section>

        {/* ---------- Pricing Card Section ---------- */}
        <Section id="harga" className="scroll-mt-20 pb-28 lg:pb-36">
          <div data-reveal className="text-center">
            <div className="flex justify-center">
              <Eyebrow>Harga Investasi</Eyebrow>
            </div>
            <h2 className="mt-5 text-4xl font-extrabold tracking-[-0.03em] sm:text-5xl">
              Satu kali bayar. <span className="lp-serif font-normal text-(--gold-hi) italic">Akses selamanya.</span>
            </h2>
            <p className="mx-auto mt-4 max-w-lg text-(--muted)">
              Aplikasinya tanpa langganan bulanan. Dapatkan bot otomatis yang bekerja 24 jam nonstop mencari calon pembeli.
            </p>
          </div>

          <div className="mx-auto mt-14 max-w-lg">
            <div
              data-reveal
              className="lp-card lp-card-glow relative overflow-hidden rounded-[32px] border border-(--gold)/50 bg-gradient-to-b from-(--ink-3) to-(--ink-2) p-8 shadow-[0_20px_60px_-15px_rgba(211,176,108,0.25)] sm:p-10"
            >
              {/* Card top banner */}
              <div className="flex items-center justify-between gap-3">
                <span className="lp-mono rounded-full border border-(--gold)/40 bg-(--gold)/10 px-3.5 py-1 text-xs font-semibold tracking-wider text-(--gold-hi) uppercase">
                  Akses Penuh · Lifetime
                </span>
                <span className="rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1 text-xs font-bold text-red-400">
                  Hemat 67%
                </span>
              </div>

              {/* Price */}
              <div className="mt-8 border-b border-(--line) pb-8">
                <div className="flex items-baseline gap-3">
                  <span className="text-lg text-(--muted) line-through decoration-red-400/80">
                    Rp 299.000
                  </span>
                  <span className="lp-serif text-5xl font-extrabold text-(--gold-hi) sm:text-6xl">
                    Rp 99.000
                  </span>
                </div>
                <p className="mt-2 text-xs text-(--muted)">
                  Sekali bayar · Akses penuh seumur hidup tanpa biaya langganan bulanan
                </p>
                <p className="mt-2 text-xs text-(--muted)">
                  Di luar harga ini: akun SendWia dan pesan WhatsApp, API Google Maps, dan token AI. Semuanya kamu bayar
                  langsung ke penyedianya.
                </p>
              </div>

              {/* Features checklist */}
              <ul className="mt-8 space-y-3.5 text-sm">
                {PRODUCT_FEATURES.map((feat) => (
                  <li key={feat} className="flex items-start gap-3">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-(--gold) text-[10px] font-black text-[#1a1408]">
                      ✓
                    </span>
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>

              {/* Action Button */}
              <div className="mt-10">
                <Cta
                  href={buyHref}
                  className="lp-btn lp-btn-gold w-full justify-center !py-3.5 text-base shadow-[0_12px_36px_rgba(211,176,108,0.45)]"
                >
                  {loggedIn ? 'Buka Dashboard' : 'Beli Sekarang · Rp 99.000'} <Arrow />
                </Cta>
                <p className="mt-3 text-center text-xs text-(--muted)">
                  ⚡ Akses langsung aktif setelah transaksi berhasil
                </p>
              </div>
            </div>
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
                {sales ? 'Beli sekali, ketik' : 'Masuk, ketik'} kata kunci pertama, dan lihat lead mengalir masuk dalam hitungan menit.
              </p>
              <div className="mt-10 flex flex-wrap justify-center gap-3">
                <Cta href={sales ? buyHref : appHref} className="lp-btn lp-btn-gold">
                  {sales ? 'Dapatkan Bot Pencari Buyer' : loggedIn ? 'Buka dashboard' : 'Masuk ke Bot Pencari Buyer'} <Arrow />
                </Cta>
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
          <p className="lp-mono text-xs">© {new Date().getFullYear()} Bot Pencari Buyer (bot24jam.com) · Bisnis jalan 24 jam tanpa nambah orang.</p>
          <div className="flex gap-5">
            <Link href="/panduan" className="transition hover:text-(--text)">
              Panduan
            </Link>
            <Link href="/privacy" className="transition hover:text-(--text)">
              Kebijakan privasi
            </Link>
          </div>
        </div>
      </footer>
    </div>
  )
}
