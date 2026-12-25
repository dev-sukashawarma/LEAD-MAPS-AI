import type { Metadata } from 'next'
import { Instrument_Serif, JetBrains_Mono } from 'next/font/google'
import Image from 'next/image'
import Link from 'next/link'
import { discountPercent, PRODUCT, PRODUCT_FEATURES, rupiah } from '../sales'
import { CheckoutForm } from './checkout-form'
import '../landing.css'

export const metadata: Metadata = {
  title: 'Checkout — Bot Pencari Buyer',
  description: 'Selesaikan pembelian Bot Pencari Buyer: sekali bayar, akses seumur hidup.',
  robots: { index: false },
}

const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--font-serif' })
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono' })

function Check() {
  return (
    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-(--gold) text-[10px] font-black text-[#1a1408]">
      ✓
    </span>
  )
}

function FeatureList({ className = '' }: { className?: string }) {
  return (
    <ul className={`space-y-3 text-sm ${className}`}>
      {PRODUCT_FEATURES.map((f) => (
        <li key={f} className="flex items-start gap-3">
          <Check />
          <span>{f}</span>
        </li>
      ))}
    </ul>
  )
}

const TRUST = [
  ['⚡', 'Sekali bayar untuk aplikasinya. SendWia & pesan WhatsApp, Google Maps, dan AI dibayar terpisah'],
  ['🖥️', 'Aplikasi Windows, data tersimpan di komputermu'],
  ['🔄', 'Update gratis otomatis, tanpa instal ulang'],
  ['💬', 'Bantuan instalasi lewat WhatsApp'],
]

export default function CheckoutPage() {
  return (
    <div className={`lp-root lp-grain ${serif.variable} ${mono.variable} min-h-screen`}>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(50%_40%_at_85%_0%,rgba(211,176,108,0.14),transparent_70%),radial-gradient(40%_40%_at_0%_100%,rgba(140,106,48,0.14),transparent_70%)]"
      />

      <header className="relative border-b border-(--line)">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
          <Link href="/" className="flex flex-col leading-tight">
            <span className="text-lg font-bold tracking-tight">
              Bot Pencari <span className="lp-gold-text">Buyer</span>
            </span>
            <span className="lp-mono text-[10px] tracking-wider text-(--muted)">bot24jam.com</span>
          </Link>
          <Link href="/#harga" className="text-sm text-(--muted) transition hover:text-(--text)">
            ← Kembali
          </Link>
        </div>
      </header>

      <main className="relative mx-auto max-w-6xl px-4 pt-8 pb-20 sm:px-6 lg:pt-12">
        {/* Steps */}
        <ol className="lp-mono mx-auto mb-10 flex max-w-xl items-center justify-center gap-2 text-[11px] tracking-wider text-(--muted) uppercase sm:gap-3">
          {['Data pembeli', 'Pembayaran', 'Akses aktif'].map((step, i) => (
            <li key={step} className="flex items-center gap-2 sm:gap-3">
              <span
                className={`grid h-6 w-6 place-items-center rounded-full border text-[10px] font-bold ${
                  i === 0 ? 'border-(--gold) bg-(--gold) text-[#1a1408]' : 'border-(--line-strong)'
                }`}
              >
                {i + 1}
              </span>
              <span className={i === 0 ? 'text-(--gold-hi)' : 'hidden sm:inline'}>{step}</span>
              {i < 2 && <span className="h-px w-5 bg-(--line-strong) sm:w-10" />}
            </li>
          ))}
        </ol>

        <div className="grid items-start gap-6 lg:grid-cols-[1fr_1.1fr] lg:gap-10">
          {/* ---------- Product summary ---------- */}
          <aside className="lp-card-glow overflow-hidden rounded-[28px] border border-(--gold)/40 shadow-[0_20px_60px_-20px_rgba(211,176,108,0.3)] lg:sticky lg:top-8">
            <div className="relative flex items-center gap-5 border-b border-(--line) bg-[radial-gradient(90%_120%_at_0%_0%,rgba(211,176,108,0.22),transparent_60%)] p-6 sm:p-8">
              <div className="relative shrink-0">
                <div aria-hidden="true" className="absolute -inset-3 rounded-[22px] bg-(--gold)/25 blur-xl" />
                <Image
                  src="/image/logo.jpg"
                  alt=""
                  priority
                  width={96}
                  height={96}
                  className="relative h-20 w-20 rounded-[18px] border border-(--gold)/50 object-cover sm:h-24 sm:w-24"
                />
              </div>
              <div>
                <span className="lp-mono rounded-full border border-(--gold)/40 bg-(--gold)/10 px-2.5 py-0.5 text-[10px] font-semibold tracking-wider text-(--gold-hi) uppercase">
                  Akses penuh · Lifetime
                </span>
                <h1 className="mt-2.5 text-2xl font-extrabold tracking-[-0.02em] sm:text-3xl">{PRODUCT.name}</h1>
                <p className="mt-1 text-sm text-(--muted)">{PRODUCT.edition}</p>
              </div>
            </div>

            <div className="p-6 sm:p-8">
              {/* On phones the feature list folds away so the form is close to the top. */}
              <details className="group lg:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold text-(--gold-hi)">
                  Lihat isi paket ({PRODUCT_FEATURES.length} fitur)
                  <span className="transition-transform group-open:rotate-180">⌄</span>
                </summary>
                <FeatureList className="mt-4" />
              </details>
              <FeatureList className="hidden lg:block" />

              <div className="mt-6 flex items-end lg:mt-7 justify-between gap-4 rounded-2xl border border-(--line) bg-(--ink)/60 p-5">
                <div>
                  <p className="text-xs text-(--muted)">Total bayar</p>
                  <p className="mt-1 text-sm text-(--muted) line-through decoration-red-400/80">{rupiah(PRODUCT.normalPrice)}</p>
                </div>
                <div className="text-right">
                  <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-0.5 text-[11px] font-bold text-red-400">
                    Hemat {discountPercent}%
                  </span>
                  <p className="lp-serif mt-1 text-4xl font-extrabold text-(--gold-hi)">{rupiah(PRODUCT.price)}</p>
                </div>
              </div>

              <ul className="mt-6 hidden gap-2.5 text-[13px] text-(--muted) sm:grid sm:grid-cols-2">
                {TRUST.map(([icon, text]) => (
                  <li key={text} className="flex items-start gap-2">
                    <span aria-hidden="true">{icon}</span>
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
            </div>
          </aside>

          {/* ---------- Buyer form ---------- */}
          <CheckoutForm />
        </div>
      </main>
    </div>
  )
}
