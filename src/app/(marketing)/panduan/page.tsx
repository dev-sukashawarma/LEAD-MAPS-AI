import type { Metadata } from 'next'
import { Instrument_Serif, JetBrains_Mono } from 'next/font/google'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { getCurrentUser } from '@/lib/auth/current-user'
import { OFFICIAL_COST, OFFICIAL_INTRO, OFFICIAL_LIMIT, OFFICIAL_STEPS, SENDWIA_APP_URL } from '@/lib/whatsapp/official-guide'
import { Toc, type TocItem } from './toc'
import '../landing.css'

export const metadata: Metadata = {
  title: 'Panduan — Bot Pencari Buyer',
  description: 'Cara memasang dan memakai Bot Pencari Buyer: instalasi, kunci API, menyambungkan WhatsApp, mencari lead, dan chat AI.',
}

const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--font-serif' })
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono' })

const TOC: TocItem[] = [
  { id: 'mulai-cepat', label: 'Mulai cepat' },
  { id: 'kebutuhan', label: 'Yang perlu disiapkan' },
  { id: 'instalasi', label: 'Instal aplikasi' },
  { id: 'kunci-api', label: 'Isi Kunci API' },
  { id: 'whatsapp', label: 'Sambungkan WhatsApp' },
  { id: 'cari-lead', label: 'Cari lead' },
  { id: 'kecepatan', label: 'Atur kecepatan kirim' },
  { id: 'mulai-chat', label: 'Mulai chat AI' },
  { id: 'balasan-ai', label: 'Balasan AI & ambil alih' },
  { id: 'email', label: 'Email AI (opsional)' },
  { id: 'akun', label: 'Akun untuk usaha lain' },
  { id: 'login-data', label: 'Login, password & data' },
  { id: 'update', label: 'Update aplikasi' },
  { id: 'masalah', label: 'Mengatasi masalah' },
]

// ---------- Small building blocks ----------

function Section({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  const n = TOC.findIndex((t) => t.id === id) + 1
  return (
    <section id={id} className="scroll-mt-24 border-t border-(--line) pt-12 pb-4 first:border-t-0 first:pt-0">
      <a href={`#${id}`} className="group inline-flex items-baseline gap-3">
        <span className="lp-mono text-xs text-(--gold)/80">{String(n).padStart(2, '0')}</span>
        <h2 className="text-2xl font-extrabold tracking-[-0.02em] sm:text-3xl">
          {title}
          <span className="ml-2 text-(--gold)/0 transition group-hover:text-(--gold)/70">#</span>
        </h2>
      </a>
      {intro && <p className="mt-3 leading-relaxed text-(--muted)">{intro}</p>}
      <div className="mt-6 space-y-5">{children}</div>
    </section>
  )
}

function H3({ children }: { children: ReactNode }) {
  return <h3 className="pt-2 text-lg font-bold text-(--text)">{children}</h3>
}

function P({ children }: { children: ReactNode }) {
  return <p className="leading-relaxed text-(--muted)">{children}</p>
}

/** A menu path, e.g. Pengaturan → Kunci API. */
function Menu({ children }: { children: ReactNode }) {
  return (
    <span className="lp-mono rounded-md border border-(--line-strong) bg-(--ink-3) px-1.5 py-0.5 text-[0.82em] whitespace-nowrap text-(--gold-hi)">
      {children}
    </span>
  )
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="space-y-3 [counter-reset:step]">{children}</ol>
}

function Step({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <li className="relative flex gap-4 rounded-2xl border border-(--line) bg-(--ink-2) p-4 [counter-increment:step] sm:p-5">
      <span className="lp-mono grid h-7 w-7 shrink-0 place-items-center rounded-full bg-(--gold) text-xs font-bold text-[#1a1408] before:content-[counter(step)]" />
      <div className="min-w-0 space-y-1.5">
        <p className="font-semibold">{title}</p>
        {children && <div className="text-sm leading-relaxed text-(--muted) [&_b]:text-(--text)">{children}</div>}
      </div>
    </li>
  )
}

function Callout({ tone = 'tip', title, children }: { tone?: 'tip' | 'warn'; title: string; children: ReactNode }) {
  const styles =
    tone === 'warn'
      ? 'border-red-400/30 bg-red-400/[0.07] [&_.ct]:text-red-300'
      : 'border-(--gold)/35 bg-(--gold)/[0.07] [&_.ct]:text-(--gold-hi)'
  return (
    <div className={`rounded-2xl border p-5 text-sm leading-relaxed ${styles}`}>
      <p className="ct font-semibold">
        {tone === 'warn' ? '⚠️ ' : '💡 '}
        {title}
      </p>
      <div className="mt-1.5 text-(--muted) [&_b]:text-(--text)">{children}</div>
    </div>
  )
}

function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="space-y-2 text-(--muted)">
      {items.map((item, i) => (
        <li key={i} className="flex gap-3 leading-relaxed [&_b]:text-(--text)">
          <span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-(--gold)" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  )
}

function Faq({ q, children }: { q: string; children: ReactNode }) {
  return (
    <details className="group rounded-2xl border border-(--line) bg-(--ink-2) px-5 py-4 open:border-(--line-strong)">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">
        {q}
        <span className="text-(--gold-hi) transition-transform group-open:rotate-45">+</span>
      </summary>
      <div className="mt-3 space-y-2 text-sm leading-relaxed text-(--muted) [&_b]:text-(--text)">{children}</div>
    </details>
  )
}

const ExtLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className="text-(--gold-hi) underline decoration-(--gold)/40 underline-offset-4 hover:decoration-(--gold-hi)">
    {children}
  </a>
)

// ---------- Page ----------

export default async function GuidePage() {
  // Opened from the app (signed in): the way back is the dashboard, not the landing page.
  const signedIn = (await getCurrentUser()) !== null
  return (
    <div className={`lp-root lp-grain ${serif.variable} ${mono.variable} min-h-screen`}>
      <header className="sticky top-0 z-40 border-b border-(--line) bg-(--ink)/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6 lg:px-10">
          <Link href="/" className="flex flex-col leading-tight">
            <span className="text-lg font-bold tracking-tight">
              Bot Pencari <span className="lp-gold-text">Buyer</span>
            </span>
            <span className="lp-mono text-[10px] tracking-wider text-(--muted)">bot24jam.com</span>
          </Link>
          <div className="flex items-center gap-5 text-sm">
            <span className="lp-mono hidden rounded-full border border-(--line-strong) px-3 py-1 text-[11px] tracking-wider text-(--gold-hi) uppercase sm:inline">
              Panduan
            </span>
            <Link href={signedIn ? '/dashboard' : '/'} className="text-(--muted) transition hover:text-(--text)">
              {signedIn ? '← Dashboard' : '← Beranda'}
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-10">
        {/* Hero */}
        <div className="relative py-14 sm:py-20">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(50%_70%_at_20%_0%,rgba(211,176,108,0.16),transparent_70%)]"
          />
          <p className="lp-mono relative text-[11px] tracking-[0.25em] text-(--gold) uppercase">Dokumentasi</p>
          <h1 className="relative mt-4 max-w-3xl text-4xl leading-[1.02] font-extrabold tracking-[-0.035em] sm:text-6xl">
            Panduan memakai <span className="lp-serif lp-gold-text font-normal italic">Bot Pencari Buyer</span>
          </h1>
          <p className="relative mt-5 max-w-2xl text-lg leading-relaxed text-(--muted)">
            Dari instal sampai bot mencari calon pembeli dan membalas chat sendiri. Ikuti urutannya sekali, setelah itu bot
            bekerja 24 jam.
          </p>
        </div>

        <div className="grid gap-10 pb-24 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-16">
          {/* Table of contents */}
          <aside className="lg:sticky lg:top-24 lg:max-h-[calc(100svh-7rem)] lg:self-start lg:overflow-y-auto">
            <details className="rounded-2xl border border-(--line) bg-(--ink-2) p-3 lg:hidden">
              <summary className="cursor-pointer list-none px-2 py-1 font-semibold">☰ Daftar isi</summary>
              <div className="mt-2">
                <Toc items={TOC} />
              </div>
            </details>
            <div className="hidden lg:block">
              <p className="lp-mono mb-3 px-3 text-[11px] tracking-[0.2em] text-(--gold) uppercase">Daftar isi</p>
              <Toc items={TOC} />
            </div>
          </aside>

          <article className="max-w-3xl min-w-0 space-y-10">
            <Section id="mulai-cepat" title="Mulai cepat" intro="Enam langkah dari nol sampai bot berjalan. Tiap langkah dijelaskan lengkap di bawah.">
              <Steps>
                <Step title="Instal aplikasi dan buat login">
                  Jalankan installer, lalu isi username dan password di layar <b>Buat Login</b>. <a href="#instalasi" className="text-(--gold-hi)">Lihat detail →</a>
                </Step>
                <Step title="Isi Kunci API">
                  API key Google (untuk mencari lead) dan token AI (untuk chat) di <Menu>Pengaturan → Kunci API</Menu>.{' '}
                  <a href="#kunci-api" className="text-(--gold-hi)">Lihat detail →</a>
                </Step>
                <Step title="Hubungkan WhatsApp lewat SendWia">
                  Siapkan nomor Official (Meta) dan template pesan pembuka di SendWia, lalu tempel API key-nya di aplikasi. <a href="#whatsapp" className="text-(--gold-hi)">Lihat detail →</a>
                </Step>
                <Step title="Cari lead">
                  Ketik jenis usaha dan kotanya di <Menu>Cari Lead</Menu>. <a href="#cari-lead" className="text-(--gold-hi)">Lihat detail →</a>
                </Step>
                <Step title="Atur kecepatan kirim">
                  Mulai pelan: 10–20 pesan pembuka per hari per nomor. <a href="#kecepatan" className="text-(--gold-hi)">Lihat detail →</a>
                </Step>
                <Step title="Mulai chat AI">
                  Pilih lead dan template pembuka, tulis arahan untuk AI, lalu biarkan AI membalas. <a href="#mulai-chat" className="text-(--gold-hi)">Lihat detail →</a>
                </Step>
              </Steps>
            </Section>

            <Section id="kebutuhan" title="Yang perlu disiapkan">
              <Bullets
                items={[
                  <>
                    <b>Laptop/PC Windows 10 atau 11 (64-bit)</b> dengan internet. Microsoft Edge (sudah bawaan Windows) dipakai sebagai
                    jendela aplikasi.
                  </>,
                  <>
                    <b>Akun SendWia</b> dengan nomor WhatsApp <b>Official (Meta)</b> dan paket yang mencakup akses REST API. Daftar di{' '}
                    <ExtLink href={SENDWIA_APP_URL}>app.sendwia.com</ExtLink>. {OFFICIAL_COST}
                  </>,
                  <>
                    <b>Akun Google Cloud</b> dengan billing aktif, untuk API key Google Places (pencarian Google Maps). Google memberi kuota
                    pemakaian gratis setiap bulan; cek{' '}
                    <ExtLink href="https://mapsplatform.google.com/pricing/">halaman harga Google Maps Platform</ExtLink>.
                  </>,
                  <>
                    <b>API key AI</b> dari salah satu penyedia: OpenAI (ChatGPT), Google Gemini, Claude (Anthropic), OpenRouter,
                    DeepSeek, atau layanan lain yang kompatibel dengan OpenAI. Biaya AI ditagih penyedia ke akunmu sendiri.
                  </>,
                ]}
              />
              <Callout title="Biarkan laptop menyala">
                Bot bekerja selama aplikasi terbuka dan laptop menyala. Aplikasi sudah mencegah Windows tidur sendiri, tapi menutup layar
                laptop biasanya tetap membuatnya tidur. Atur di <Menu>Settings Windows → Power → Lid & power button</Menu>:{' '}
                <b>saat layar ditutup → Do nothing</b>, terutama saat dicolok ke listrik.
              </Callout>
            </Section>

            <Section id="instalasi" title="Instal aplikasi">
              <Steps>
                <Step title="Jalankan installer">
                  Buka file <b>BotPencariBuyer-Setup-…exe</b> yang kamu terima setelah pembelian (sekitar 30 MB), lalu klik{' '}
                  <b>Install</b>. Tidak perlu akses admin.
                </Step>
                <Step title="Kalau muncul “Windows protected your PC”">
                  Klik <b>More info</b> (Info selengkapnya), lalu <b>Run anyway</b> (Tetap jalankan). Peringatan ini muncul karena
                  aplikasi baru belum dikenal Windows SmartScreen.
                </Step>
                <Step title="Buka Bot Pencari Buyer">
                  Dari ikon di desktop atau Start Menu. Pembukaan pertama bisa sekitar 30 detik karena antivirus memeriksa file baru;
                  berikutnya hanya beberapa detik.
                </Step>
                <Step title="Buat login">
                  Isi <b>username</b> dan <b>password</b> (minimal 8 karakter) di layar <b>Buat Login</b>. Dashboard langsung terbuka,
                  dan berikutnya kamu masuk otomatis tanpa mengetik password.
                </Step>
              </Steps>
              <H3>Ikon di tray (pojok kanan bawah, dekat jam)</H3>
              <P>
                Selama aplikasi berjalan, ikon Bot Pencari Buyer ada di tray. Menutup jendela <b className="text-(--text)">tidak</b>{' '}
                menghentikan bot: bot tetap bekerja di belakang.
              </P>
              <Bullets
                items={[
                  <>
                    <b>Klik dua kali</b> ikon: membuka jendela aplikasi lagi.
                  </>,
                  <>
                    <b>Klik kanan</b> ikon: Buka folder data, Buka folder log, Cek update, Ganti password, Atur ulang login, dan{' '}
                    <b>Keluar (bot berhenti)</b>.
                  </>,
                  <>Kalau ikonnya tidak terlihat, klik tanda panah ^ di tray untuk menampilkan ikon tersembunyi.</>,
                ]}
              />
            </Section>

            <Section
              id="kunci-api"
              title="Isi Kunci API"
              intro={
                <>
                  Buka <Menu>Pengaturan → Kunci API</Menu>. Key disimpan terenkripsi di laptopmu dan hanya dipakai untuk akunmu.
                </>
              }
            >
              <H3>1. API key Google (untuk mencari lead)</H3>
              <Steps>
                <Step title="Buka Google Cloud Console">
                  Masuk ke <ExtLink href="https://console.cloud.google.com/">console.cloud.google.com</ExtLink> dan buat project baru
                  (misalnya “Bot Pencari Buyer”).
                </Step>
                <Step title="Aktifkan Places API (New)">
                  Di menu <b>APIs & Services → Library</b>, cari <b>Places API (New)</b>, lalu klik <b>Enable</b>.
                </Step>
                <Step title="Sambungkan billing">
                  Google meminta kartu untuk billing walau pemakaian kecil masuk kuota gratis. Ikuti petunjuk <b>Billing</b> di console.
                </Step>
                <Step title="Buat API key">
                  Buka <b>APIs & Services → Credentials → Create credentials → API key</b>, lalu salin key-nya (diawali “AIza…”).
                  Disarankan: klik <b>Restrict key</b> dan pilih Places API (New) saja.
                </Step>
                <Step title="Tempel di aplikasi">
                  Tempel di kolom API key Google, klik <b>Tes</b> untuk memastikan key bekerja, lalu <b>Simpan key Google</b>.
                </Step>
              </Steps>

              <H3>2. Token AI (untuk membalas chat dan menulis email)</H3>
              <Steps>
                <Step title="Pilih penyedia AI">
                  Pilih di <b>Penyedia AI</b>: OpenAI (ChatGPT), Google Gemini, Claude (Anthropic), OpenRouter, DeepSeek, atau Lainnya
                  (OpenAI-compatible). Model bawaan sudah diisi otomatis.
                </Step>
                <Step title="Buat dan tempel API key">
                  Ambil key dari situs penyedia (link-nya tertera di bawah kolom), lalu tempel di <b>API key AI</b>.
                </Step>
                <Step title="Tes, lalu simpan">
                  Klik <b>Muat daftar model</b> bila ingin memilih model lain, <b>Tes balasan AI</b> untuk melihat contoh balasan, lalu{' '}
                  <b>Simpan pengaturan AI</b>.
                </Step>
              </Steps>
              <Callout title="Hemat biaya AI">
                Model “mini” atau “flash” sudah cukup bagus untuk chat jualan dan jauh lebih murah. Isi saldo kecil dulu di akun penyedia
                AI, lalu pantau pemakaiannya di dashboard penyedia.
              </Callout>
            </Section>

            <Section id="whatsapp" title="Sambungkan WhatsApp">
              <P>{OFFICIAL_INTRO}</P>
              <Steps>
                {OFFICIAL_STEPS.map((s) => (
                  <Step key={s.title} title={s.title}>
                    {s.body}
                  </Step>
                ))}
              </Steps>
              <Callout title="Biaya pesan">{OFFICIAL_COST}</Callout>

              <H3>Menempel API key di aplikasi</H3>
              <Steps>
                <Step title="Buka Kelola nomor">
                  Di menu <Menu>WhatsApp AI</Menu>, klik <b>Kelola nomor</b>.
                </Step>
                <Step title="Tempel API key SendWia">
                  Key-nya diawali <b>swk_live_</b>. Klik <b>Hubungkan</b>; key dicek ke SendWia lalu disimpan terenkripsi. Key uji (
                  <b>swk_test_</b>) juga diterima, tapi tidak pernah mengirim pesan sungguhan.
                </Step>
                <Step title="Cek nomornya">
                  Nomor Official dari akun SendWia-mu muncul sendiri. Menambah atau menghapus nomor dilakukan di SendWia; setelah itu
                  klik <b>Muat ulang</b>. Batas harian berlaku per nomor.
                </Step>
              </Steps>
              <Callout title="Matikan bot SendWia di nomor ini">
                Yang membalas lead adalah AI di aplikasi ini. Kalau bot bawaan SendWia juga aktif di nomor yang sama, lead bisa dibalas dua
                kali.
              </Callout>

              <H3>Cara kerja template dan variabel</H3>
              <Bullets
                items={[
                  <>
                    <b>Pesan pertama selalu template.</b> Kamu menulisnya di SendWia, menu <b>Templates</b>, dan Meta yang menyetujui. AI
                    tidak menulis pesan WhatsApp pertama.
                  </>,
                  <>
                    <b>Variabel</b> adalah bagian yang berubah untuk tiap lead. Saat memulai chat, kamu memilih isinya: nama usaha, kota,
                    kategori, atau teks tetap yang sama untuk semua.
                  </>,
                  <>
                    Contoh: “Halo {'{{1}}'}, kami supplier kopi untuk usaha di {'{{2}}'}. Boleh kami kirim daftar harganya?” dengan{' '}
                    {'{{1}}'} = nama dan {'{{2}}'} = kota.
                  </>,
                  <>
                    Variabel hanya didukung di isi pesan. Template dengan variabel di judul atau tombol, carousel, dan kode OTP tidak bisa
                    dipakai di sini.
                  </>,
                ]}
              />

              <H3>Jendela 24 jam</H3>
              <P>
                Setelah lead membalas, kamu dan AI bebas mengirim pesan dan foto selama <b className="text-(--text)">24 jam sejak pesan
                terakhirnya</b>. Setiap kali lead menulis lagi, hitungannya mulai dari awal. Lewat dari itu, Meta tidak mengizinkan balasan
                bebas: tunggu lead menulis lagi.
              </P>
              <H3>Opsional: balasan lewat scan QR (hemat)</H3>
              <P>
                Balasan lewat SendWia gratis 1.000 pesan per nomor per bulan, selebihnya berbayar. Kalau chat-mu lebih ramai dari itu,
                balasan AI dan balasan manual bisa dikirim lewat perangkat tertaut di nomor yang sama. Pesan pembuka tetap template
                lewat SendWia.
              </P>
              <Bullets
                items={[
                  <>
                    <b>Syarat:</b> nomornya terhubung dalam mode <b>Coexistence</b> di SendWia, jadi masih aktif di aplikasi WhatsApp
                    Business di HP. Nomor WABA standar tidak bisa.
                  </>,
                  <>
                    <b>Cara:</b> <Menu>WhatsApp AI → Kelola nomor</Menu>, klik <b>Hubungkan</b> di bagian <b>Balasan lewat scan QR</b>,
                    lalu scan dari HP nomor itu lewat <b>Perangkat tertaut</b>.
                  </>,
                  <>
                    <b>Kalau terputus</b>, balasan otomatis pindah lagi ke SendWia, sehingga bisa dikenai biaya.
                  </>,
                ]}
              />
              <Callout tone="warn" title="Ini cara tidak resmi">
                Membalas otomatis lewat perangkat tertaut melanggar ketentuan WhatsApp. Kalau terdeteksi, nomor Official-mu bisa diblokir
                beserta template dan riwayatnya. Pakai hanya kalau kamu menerima risikonya.
              </Callout>
              <H3>Pesan masuk: tidak ada yang perlu diatur</H3>
              <P>
                Di aplikasi desktop, balasan lead dicek ke SendWia tiap beberapa detik. Kalau aplikasinya dipasang di server dengan alamat
                https publik, SendWia mengirimnya langsung saat itu juga (webhook), dan pemasangannya otomatis.
              </P>
              <Callout tone="warn" title="Kirim hanya ke orang yang setuju dihubungi">
                Meta mewajibkan penerima sudah setuju menerima pesan WhatsApp dari usahamu. Nomor yang tampil di Google Maps bukan berarti
                pemiliknya sudah setuju. Kalau banyak yang memblokir atau melaporkan, Meta bisa membatasi nomormu. {OFFICIAL_LIMIT}
              </Callout>
            </Section>

            <Section
              id="cari-lead"
              title="Cari lead"
              intro={
                <>
                  Buka <Menu>Cari Lead</Menu>. Bot mencari bisnis di Google Maps beserta nomor teleponnya.
                </>
              }
            >
              <Steps>
                <Step title="Pilih jenis pencarian">
                  <b>Bisnis</b> untuk calon pembeli atau mitra, atau <b>Investor</b> untuk mencari investor (hasilnya dicek AI agar yang
                  bukan investor tersaring).
                </Step>
                <Step title="Isi kata kunci">
                  Jenis usaha yang ingin kamu tawari, misalnya <i>kafe</i>, <i>dokter gigi</i>, <i>bengkel</i>, <i>distributor sembako</i>.
                </Step>
                <Step title="Pilih lokasi">
                  Pilih <b>Negara</b> dan <b>Kota</b> (atau Semua kota). Untuk Indonesia, kamu bisa mempersempit ke satu{' '}
                  <b>Kecamatan</b>. Atur juga <b>Maksimal hasil</b>.
                </Step>
                <Step title="Klik Cari lead">
                  Hasilnya tersimpan otomatis di <Menu>Lead Tersimpan</Menu>.
                </Step>
              </Steps>
              <H3>Di Lead Tersimpan</H3>
              <Bullets
                items={[
                  <>
                    <b>Status WA</b> menunjukkan nomor yang bisa dihubungi lewat WhatsApp.
                  </>,
                  <>
                    <b>Tentang</b>: ringkasan singkat dari AI tentang usaha itu, supaya pesannya nyambung.
                  </>,
                  <>
                    Bisa dicari, diekspor lewat tombol <b>Export CSV</b>, atau dihapus.
                  </>,
                ]}
              />
              <Callout title="Hasil lebih bagus">
                Kata kunci spesifik (“kedai kopi”, “toko bangunan”) memberi hasil lebih tepat daripada kata umum (“toko”). Coba beberapa
                kota atau kecamatan untuk area yang lebih luas.
              </Callout>
            </Section>

            <Section
              id="kecepatan"
              title="Atur kecepatan kirim"
              intro={
                <>
                  Buka <Menu>Pengaturan</Menu>, bagian <b className="text-(--text)">Pesan pembuka WhatsApp</b>. Nilai bawaan sengaja
                  dibuat pelan.
                </>
              }
            >
              <Bullets
                items={[
                  <>
                    <b>Batas harian per nomor</b>: jumlah pesan pembuka per hari. Mulai dari 10–20, naikkan sedikit tiap beberapa hari bila
                    lancar. Meta punya batasnya sendiri: nomor baru biasanya 250 orang per hari sebelum verifikasi bisnis.
                  </>,
                  <>
                    <b>Jeda antar pesan</b>: jarak antar pesan pembuka (acak di antara dua angka yang kamu isi).
                  </>,
                  <>
                    <b>Jam kirim</b>: pesan dikirim di jam kerja sesuai waktu lokal lead; di luar itu menunggu di antrian. Atau nyalakan{' '}
                    <b>Kirim kapan saja (24 jam)</b>.
                  </>,
                ]}
              />
              <P>
                Klik <b className="text-(--text)">Simpan pengaturan</b> di bagian bawah halaman setelah mengubah.
              </P>
            </Section>

            <Section id="mulai-chat" title="Mulai chat AI">
              <Steps>
                <Step title="Buka WhatsApp AI → + Mulai chat AI">
                  Pastikan nomor WhatsApp sudah <b>Terhubung</b> dan minimal satu template sudah disetujui Meta.
                </Step>
                <Step title="Pilih lead">
                  Centang lead yang ingin disapa (bisa banyak sekaligus). Pilih yang sudah setuju dihubungi lewat WhatsApp.
                </Step>
                <Step title="Pilih nomor dan template pembuka">
                  Pilih <b>Kirim dari</b> nomor mana, pilih template, lalu isi tiap variabelnya: nama, kota, kategori, atau teks tetap.
                </Step>
                <Step title="Tulis arahan untuk AI">
                  Tulis siapa kamu, apa yang dijual, harga dan promo, cara order atau rekening, tujuan chat, dan gaya bahasanya. Arahan
                  ini dipakai AI untuk membalas, dan satu-satunya sumber faktanya: yang tidak kamu tulis tidak akan dikarang.
                </Step>
                <Step title="Tambah foto (opsional)">
                  <b>Foto produk atau foto promosi</b> (JPG atau PNG, maksimal 5 MB) dikirim AI otomatis saat calon pembeli minta foto,
                  katalog, atau daftar harga.
                </Step>
                <Step title="Mulai">
                  Pesan pembuka masuk antrian dan dikirim bertahap sesuai jeda dan batas harian. Saat lead membalas, AI yang menjawab.
                </Step>
              </Steps>
              <H3>Contoh arahan untuk AI</H3>
              <div className="rounded-2xl border border-(--line-strong) bg-(--ink-3) p-5 text-sm leading-relaxed text-(--text)">
                Saya Dimas dari Kopi Nusantara, supplier biji kopi arabika &amp; robusta lokal untuk warung, kafe dan resto. Harga mulai
                Rp85.000/kg (robusta) dan Rp140.000/kg (arabika). Gratis ongkir area Bandung, minimal order 2 kg. Ada sampel gratis 100
                gram. Pembayaran transfer BCA 1234567890 a.n. Dimas Pratama. Tujuan: tawarkan sampel gratis lalu order pertama. Nada
                santai tapi sopan, panggil &quot;Kak&quot;.
              </div>
            </Section>

            <Section id="balasan-ai" title="Balasan AI & ambil alih">
              <P>
                AI membalas seperti orang: menunggu lead selesai mengetik, menjawab singkat dalam satu pesan, mengikuti bahasa dan
                gaya lead, dan menggiring ke penawaran. Atur di <Menu>Pengaturan → Balasan AI</Menu>:
              </P>
              <Bullets
                items={[
                  <>
                    <b>AI membalas otomatis</b>: matikan bila ingin membalas semua chat sendiri.
                  </>,
                  <>
                    <b>Serahkan ke manusia saat calon pembeli tertarik</b>: AI menjawab dulu, lalu berhenti dan mengabarimu begitu
                    lead tertarik, supaya kamu yang closing.
                  </>,
                  <>
                    <b>Maksimal balasan AI per chat</b> dan <b>Tunggu sebelum membalas</b>.
                  </>,
                  <>
                    <b>Pecah balasan jadi beberapa pesan</b>: lebih mirip orang mengetik, tapi tiap pesan dihitung dan bisa ditagih
                    sendiri. Bawaannya mati.
                  </>,
                  <>
                    <b>Notifikasi perlu dibalas</b>: hubungkan <b>Telegram</b> agar selalu dikabari saat ada chat yang butuh kamu. Bisa
                    juga isi <b>Nomor WhatsApp-mu</b>, tapi notifikasi WhatsApp hanya sampai kalau kamu mengirim pesan ke nomor bot
                    dalam 24 jam terakhir (aturan Meta).
                  </>,
                ]}
              />
              <H3>Mengelola percakapan</H3>
              <Bullets
                items={[
                  <>
                    Di <Menu>WhatsApp AI</Menu>, filter <b>Semua</b>, <b>Tertarik</b>, atau <b>Butuh Manusia</b>.
                  </>,
                  <>
                    Chat bertanda <b>Perlu dibalas manusia</b> (misalnya ada bukti transfer, nego harga, atau pertanyaan di luar arahan):
                    balas sendiri dari kolom chat, selama masih dalam 24 jam sejak pesan terakhir lead. Klik <b>Serahkan ke AI</b> bila
                    ingin AI melanjutkan.
                  </>,
                  <>
                    <b>Saklar AI</b> di bawah menu kiri (“AI aktif — Klik untuk hentikan semua”) menghentikan semua pengiriman dan balasan
                    seketika.
                  </>,
                  <>Lead yang membalas “stop” atau “berhenti” otomatis tidak dihubungi lagi.</>,
                ]}
              />
              <Callout title="Pembayaran tetap kamu yang konfirmasi">
                AI bisa mengecek bukti transfer terhadap total dan rekening, tapi tidak pernah menyatakan pembayaran diterima. Chat itu
                ditandai Perlu dibalas manusia agar kamu yang mengecek mutasi dan memproses pesanan.
              </Callout>
            </Section>

            <Section
              id="email"
              title="Email AI (opsional)"
              intro="Selain WhatsApp, bot bisa mengirim email pembuka dan membalas email lead."
            >
              <Steps>
                <Step title="Buka Email AI → Hubungkan email">
                  Isi akun email pengirim (SMTP untuk mengirim, IMAP untuk membaca balasan). Untuk Gmail, pakai <b>App Password</b>, bukan
                  password biasa.
                </Step>
                <Step title="Atur batas harian email">
                  Di <Menu>Pengaturan → Email pembuka</Menu>. Akun email baru aman di 20–50 per hari; naikkan pelan-pelan agar tidak masuk
                  spam.
                </Step>
              </Steps>
            </Section>

            <Section id="akun" title="Akun untuk usaha lain">
              <P>
                Punya beberapa usaha? Buat login tambahan di <Menu>Pengaturan → Akun pengguna</Menu>. Setiap akun punya data sendiri:
                lead, nomor WhatsApp, chat, email, dan pengaturan, terpisah dari akun utama.
              </P>
            </Section>

            <Section id="login-data" title="Login, password & data">
              <H3>Lupa atau ganti password</H3>
              <P>
                Klik kanan ikon tray → <b className="text-(--text)">Ganti password…</b>, isi password baru dua kali, selesai. Tidak perlu
                password lama atau kode verifikasi; aplikasi terbuka ulang sebentar dan data tetap aman. Klik dua kali ikon tray juga
                selalu membuka aplikasi tanpa password.
              </P>
              <H3>Atur ulang login</H3>
              <P>
                Klik kanan ikon tray → <b className="text-(--text)">Atur ulang login…</b> untuk membuat username dan password baru dari
                awal. Data tidak terhapus.
              </P>
              <H3>Di mana data saya?</H3>
              <P>
                Data aplikasi (database lead dan chat, foto yang kamu unggah, log) ada di laptopmu, di folder yang terbuka lewat klik kanan
                ikon tray → <b className="text-(--text)">Buka folder data</b>. Uninstall dan update tidak menghapusnya.
              </P>
              <Callout title="Cadangkan data">
                Klik kanan ikon tray → <b>Keluar</b>, lalu salin seluruh folder data ke flashdisk atau Google Drive. Untuk pindah laptop,
                instal aplikasinya di laptop baru, jalankan sekali, Keluar, lalu timpa folder datanya dengan cadangan.
              </Callout>
            </Section>

            <Section id="update" title="Update aplikasi">
              <P>
                Aplikasi mengecek versi baru otomatis beberapa jam sekali (atau klik kanan ikon tray → <b className="text-(--text)">Cek
                update</b>). Bila ada, versi baru diunduh di belakang lalu muncul pertanyaan <b className="text-(--text)">Pasang
                sekarang?</b>. Aplikasi tertutup dan terbuka lagi sendiri dalam beberapa detik. Tidak perlu uninstall, dan data serta
                login tidak berubah.
              </P>
              <Callout tone="warn" title="Pindah dari versi scan QR">
                Versi ini memakai nomor WhatsApp resmi lewat SendWia, jadi nomor yang dulu disambungkan lewat scan QR berhenti dipakai.
                Cadangkan folder data dulu sebelum update. Setelah update: hubungkan nomor Official di SendWia lalu tempel API key-nya,
                keluarkan perangkat lama di WhatsApp HP (Perangkat tertaut), dan hapus folder <b>wa-session</b> di folder data. Lead
                yang masih antri kembali ke daftar lead baru, dan riwayat chat tetap ada.
              </Callout>
            </Section>

            <Section id="masalah" title="Mengatasi masalah">
              <div className="space-y-3">
                <Faq q="AI tidak membalas chat">
                  <p>Cek berurutan:</p>
                  <p>
                    1) Saklar di kiri bawah harus <b>AI aktif</b>. 2) <Menu>Pengaturan → Balasan AI</Menu>: <b>AI membalas otomatis</b>{' '}
                    menyala. 3) <Menu>Pengaturan → Kunci API</Menu>: klik <b>Tes balasan AI</b>; bila gagal, cek key atau saldo di akun
                    penyedia AI. 4) Chat itu tidak sedang ditandai <b>Perlu dibalas manusia</b> dan belum melewati maksimal balasan AI. 5) Pesan
                    terakhir lead belum lewat 24 jam.
                  </p>
                </Faq>
                <Faq q="Pencarian gagal atau hasilnya kosong">
                  <p>
                    Pastikan API key Google sudah disimpan dan tombol <b>Tes</b> berhasil, <b>Places API (New)</b> sudah di-enable, dan
                    billing project aktif. Hasil kosong bisa juga karena kata kunci terlalu sempit: coba kata lain atau kota lain.
                  </p>
                </Faq>
                <Faq q="API key SendWia ditolak">
                  <p>
                    Salin ulang key secara utuh dari SendWia, <b>Developer → API Keys</b>: harus diawali <b>swk_live_</b> dan belum dihapus.
                    Pastikan paket SendWia-mu mencakup REST API, key-nya berlaku untuk semua device akun, dan akunmu punya nomor{' '}
                    <b>Official (Meta)</b>. Nomor Unofficial tidak dipakai.
                  </p>
                </Faq>
                <Faq q="Saldo SendWia habis atau pengiriman dijeda sendiri">
                  <p>
                    Kalau saldo habis, batas pengeluaran tercapai, atau pembayaran Meta belum dipasang, semua pengiriman dijeda supaya
                    antrian tidak gagal satu per satu. Alasannya tampil di aplikasi. Isi saldo atau perbaiki pembayarannya di SendWia,
                    lalu klik <b>Lanjutkan Pengiriman</b>. Pesan yang belum terkirim tetap ada di antrian.
                  </p>
                </Faq>
                <Faq q="Template tidak muncul, masih pending, atau ditolak">
                  <p>
                    Hanya template yang sudah disetujui Meta yang bisa dipilih. Cek statusnya di SendWia, menu <b>Templates</b>. Masih
                    ditinjau: tunggu keputusan Meta. Ditolak: baca alasannya, perbaiki isinya, lalu ajukan lagi. Kalau mengirim dari
                    beberapa nomor sekaligus, template-nya harus tersedia untuk semua nomor itu.
                  </p>
                </Faq>
                <Faq q="Pesan WhatsApp gagal terkirim">
                  <p>
                    Penyebab yang umum: nomor lead tidak terdaftar di WhatsApp (ditandai <b>Bukan WA</b>), lead sudah meminta berhenti, atau
                    sudah lewat 24 jam sejak pesan terakhir lead sehingga balasan bebas tidak diizinkan. Gangguan jaringan dicoba lagi
                    otomatis.
                  </p>
                </Faq>
                <Faq q="Nomor WhatsApp tidak terhubung">
                  <p>
                    Buka <Menu>WhatsApp AI → Kelola nomor</Menu> dan klik <b>Muat ulang</b>. Kalau tetap tidak terhubung, cek status nomor
                    itu di SendWia; menyambungkannya kembali juga dilakukan di sana.
                  </p>
                </Faq>
                <Faq q="Nomor WhatsApp dibatasi Meta">
                  <p>
                    Biasanya karena terlalu banyak penerima yang memblokir atau melaporkan. Cek status nomor di SendWia atau WhatsApp Manager
                    dan ikuti petunjuk Meta di sana. Setelah pulih: kirim hanya ke orang yang setuju dihubungi, turunkan batas harian, dan
                    pastikan template-nya relevan untuk penerimanya.
                  </p>
                </Faq>
                <Faq q="Jendela tertutup, apakah bot berhenti?">
                  <p>
                    Tidak. Bot tetap jalan selama ikon ada di tray. Bot berhenti hanya lewat klik kanan ikon → <b>Keluar</b>, saat laptop
                    mati atau tidur, atau tanpa internet.
                  </p>
                </Faq>
                <Faq q="Aplikasi tidak mau terbuka / “Server tidak merespons”">
                  <p>
                    Tutup lewat klik kanan ikon tray → Keluar, lalu buka lagi. Bila tetap gagal, buka klik kanan ikon tray →{' '}
                    <b>Buka folder log</b> dan kirim file <b>server.log</b> dan <b>worker.log</b> ke admin.
                  </p>
                </Faq>
                <Faq q="Muncul “Windows protected your PC” saat instal">
                  <p>
                    Klik <b>More info</b> → <b>Run anyway</b>. Ini peringatan standar Windows untuk aplikasi baru yang belum banyak
                    diunduh.
                  </p>
                </Faq>
              </div>
              <Callout title="Masih butuh bantuan?">
                Hubungi admin lewat kontak yang kamu terima saat pembelian. Sertakan screenshot dan langkah yang sudah dicoba agar cepat terbantu.
              </Callout>
            </Section>
          </article>
        </div>
      </div>

      <footer className="border-t border-(--line)">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-8 text-sm text-(--muted) sm:flex-row sm:px-6 lg:px-10">
          <p className="lp-mono text-xs">© {new Date().getFullYear()} Bot Pencari Buyer · bot24jam.com</p>
          <div className="flex gap-5">
            <Link href="/" className="hover:text-(--text)">
              Beranda
            </Link>
            <Link href="/privacy" className="hover:text-(--text)">
              Kebijakan privasi
            </Link>
          </div>
        </div>
      </footer>
    </div>
  )
}
