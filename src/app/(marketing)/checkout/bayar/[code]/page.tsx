import type { Metadata } from 'next'
import { Instrument_Serif, JetBrains_Mono } from 'next/font/google'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { findOrder, publicOrder } from '@/lib/payments/orders'
import { ordersDb } from '@/lib/payments/server'
import { PRODUCT, SELLER_WHATSAPP } from '../../../sales'
import { PaymentStatus } from './payment-status'
import '../../../landing.css'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Pembayaran — Bot Pencari Buyer',
  robots: { index: false },
}

const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--font-serif' })
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono' })

export default async function PayPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const order = findOrder(ordersDb(), code)
  if (!order) notFound()

  return (
    <div className={`lp-root lp-grain ${serif.variable} ${mono.variable} min-h-screen`}>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(50%_40%_at_50%_0%,rgba(211,176,108,0.14),transparent_70%)]"
      />
      <header className="relative border-b border-(--line)">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4 sm:px-6">
          <Link href="/" className="flex flex-col leading-tight">
            <span className="text-lg font-bold tracking-tight">
              Bot Pencari <span className="lp-gold-text">Buyer</span>
            </span>
            <span className="lp-mono text-[10px] tracking-wider text-(--muted)">bot24jam.com</span>
          </Link>
          <span className="lp-mono text-xs text-(--muted)">{order.code}</span>
        </div>
      </header>
      <main className="relative mx-auto max-w-xl px-4 pt-8 pb-20 sm:px-6">
        <PaymentStatus
          initial={publicOrder(order)}
          productName={PRODUCT.name}
          downloadUrl={process.env.PRODUCT_DOWNLOAD_URL || null}
          sellerWhatsapp={SELLER_WHATSAPP || null}
        />
      </main>
    </div>
  )
}
