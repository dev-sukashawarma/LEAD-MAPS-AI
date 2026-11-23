'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { paymentMethod } from '@/lib/payments/methods'
import type { PublicOrder } from '@/lib/payments/orders'

const rupiah = (n: number) => `Rp ${n.toLocaleString('id-ID')}`
const POLL_MS = 5000

/** Short how-to per method, the way the banks' apps name things. */
const HOW_TO: Record<string, string[]> = {
  qris: ['Buka GoPay, DANA, OVO, ShopeePay, LinkAja atau m-banking apa pun.', 'Pilih Scan / Bayar QRIS, lalu arahkan ke kode QR di atas.', 'Pastikan nominal sesuai, lalu konfirmasi.'],
  bca: ['Buka BCA mobile / myBCA / KlikBCA, atau ATM BCA.', 'Pilih m-Transfer → BCA Virtual Account.', 'Masukkan nomor VA di atas, cek nama & nominal, lalu bayar.'],
  bni: ['Buka BNI Mobile Banking atau ATM BNI.', 'Pilih Transfer → Virtual Account Billing.', 'Masukkan nomor VA di atas, cek nominal, lalu bayar.'],
  bri: ['Buka BRImo atau ATM BRI.', 'Pilih Pembayaran → BRIVA.', 'Masukkan nomor VA di atas, cek nominal, lalu bayar.'],
  mandiri: ['Buka Livin’ by Mandiri atau ATM Mandiri.', 'Pilih Bayar → Multipayment, cari kode perusahaan di atas (Midtrans).', 'Masukkan kode bayar, cek nominal, lalu bayar.'],
  permata: ['Buka PermataMobile X atau ATM Permata.', 'Pilih Pembayaran → Virtual Account.', 'Masukkan nomor VA di atas, cek nominal, lalu bayar.'],
  cimb: ['Buka OCTO Mobile atau ATM CIMB Niaga.', 'Pilih Transfer → Virtual Account / Pembayaran.', 'Masukkan nomor VA di atas, cek nominal, lalu bayar.'],
}

function useCountdown(until: string | null): string | null {
  // Starts after mount: the server's clock and the browser's would render different seconds.
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  if (!until || now === null) return null
  const left = Math.max(0, new Date(until).getTime() - now)
  const h = Math.floor(left / 3_600_000)
  const m = Math.floor((left % 3_600_000) / 60_000)
  const s = Math.floor((left % 60_000) / 1000)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-(--line-strong) bg-(--ink)/70 px-5 py-4">
      <div className="min-w-0">
        <p className="text-xs text-(--muted)">{label}</p>
        <p className="lp-mono mt-1 text-xl font-bold tracking-wider break-all text-(--gold-hi) sm:text-2xl">{value}</p>
      </div>
      <button
        type="button"
        onClick={() => {
          navigator.clipboard?.writeText(value).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1800)
          })
        }}
        className="shrink-0 rounded-full border border-(--gold)/50 px-4 py-2 text-sm font-semibold text-(--gold-hi) transition hover:bg-(--gold)/10"
      >
        {copied ? 'Tersalin ✓' : 'Salin'}
      </button>
    </div>
  )
}

export function PaymentStatus({
  initial,
  productName,
  downloadUrl,
  sellerWhatsapp,
}: {
  initial: PublicOrder
  productName: string
  downloadUrl: string | null
  sellerWhatsapp: string | null
}) {
  const [order, setOrder] = useState(initial)
  const [checking, setChecking] = useState(false)
  const countdown = useCountdown(order.status === 'pending' ? order.expiresAt : null)
  const method = paymentMethod(order.method)

  async function check() {
    setChecking(true)
    try {
      const res = await fetch(`/api/checkout/${order.code}`, { cache: 'no-store' })
      const data = (await res.json().catch(() => ({}))) as { order?: PublicOrder }
      if (data.order) setOrder(data.order)
    } finally {
      setChecking(false)
    }
  }

  // Watch for the payment while the page is open.
  useEffect(() => {
    if (order.status !== 'pending') return
    const t = setInterval(check, POLL_MS)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.status, order.code])

  const help = sellerWhatsapp
    ? `https://wa.me/${sellerWhatsapp}?text=${encodeURIComponent(`Halo Admin, saya butuh bantuan untuk pesanan ${order.code}.`)}`
    : null

  if (order.status === 'paid') {
    return (
      <div className="lp-pop rounded-[28px] border border-(--green)/40 bg-[radial-gradient(90%_70%_at_50%_0%,rgba(47,191,134,0.18),transparent_70%),var(--ink-2)] p-8 text-center sm:p-10">
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-(--green) text-3xl text-white shadow-[0_10px_40px_-8px_rgba(47,191,134,0.7)]">✓</div>
        <h1 className="mt-6 text-3xl font-extrabold tracking-[-0.02em]">Pembayaran berhasil!</h1>
        <p className="mt-3 text-(--muted)">
          Terima kasih, {order.name}. Pesanan <span className="lp-mono text-(--text)">{order.code}</span> untuk {productName} sudah lunas ({rupiah(order.amount)}).
        </p>
        {downloadUrl ? (
          <a href={downloadUrl} className="lp-btn lp-btn-gold mt-8 w-full justify-center !py-4 text-base">
            Unduh Bot Pencari Buyer
          </a>
        ) : (
          <p className="mt-6 rounded-2xl border border-(--line) bg-(--ink)/60 p-4 text-sm">
            Link unduhan & panduan instalasi akan dikirim ke email dan WhatsApp-mu sebentar lagi.
          </p>
        )}
        {help && (
          <a href={help} target="_blank" rel="noopener noreferrer" className="mt-4 inline-block text-sm text-(--gold-hi) underline-offset-4 hover:underline">
            Butuh bantuan instalasi? Chat admin
          </a>
        )}
      </div>
    )
  }

  if (order.status !== 'pending') {
    return (
      <div className="lp-pop rounded-[28px] border border-(--line-strong) bg-(--ink-2) p-8 text-center sm:p-10">
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-full border border-red-400/40 bg-red-400/10 text-3xl">⌛</div>
        <h1 className="mt-6 text-2xl font-extrabold">{order.status === 'expired' ? 'Waktu pembayaran habis' : 'Pembayaran dibatalkan'}</h1>
        <p className="mt-3 text-(--muted)">Tidak ada dana yang ditarik. Kamu bisa membuat pesanan baru kapan saja.</p>
        <Link href="/checkout" className="lp-btn lp-btn-gold mt-8 w-full justify-center !py-4 text-base">
          Buat pesanan baru
        </Link>
      </div>
    )
  }

  return (
    <div className="lp-pop space-y-5">
      <div className="text-center">
        <p className="lp-mono inline-flex items-center gap-2 rounded-full border border-(--gold)/40 bg-(--gold)/10 px-3.5 py-1 text-[11px] tracking-wider text-(--gold-hi) uppercase">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-(--gold-hi)" /> Menunggu pembayaran
        </p>
        <h1 className="mt-4 text-2xl font-extrabold tracking-[-0.02em] sm:text-3xl">Selesaikan pembayaranmu</h1>
        {countdown && (
          <p className="mt-2 text-sm text-(--muted)">
            Bayar sebelum <span className="lp-mono font-semibold text-(--text)">{countdown}</span>
          </p>
        )}
      </div>

      <div className="rounded-[28px] border border-(--gold)/40 bg-[radial-gradient(100%_60%_at_100%_0%,rgba(211,176,108,0.14),transparent_60%),var(--ink-2)] p-6 sm:p-8">
        <div className="flex items-center gap-4">
          {method && (
            <span className="grid h-11 w-[5.5rem] shrink-0 place-items-center rounded-lg bg-white px-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={method.icon} alt="" className="max-h-8 max-w-full object-contain" />
            </span>
          )}
          <div>
            <p className="font-semibold">{method?.label ?? order.method}</p>
            <p className="text-xs text-(--muted)">{productName}</p>
          </div>
        </div>

        <div className="mt-6 space-y-3">
          {order.hasQr && (
            <div className="rounded-2xl bg-white p-4 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/checkout/${order.code}/qr`} alt="Kode QRIS" className="mx-auto aspect-square w-full max-w-[18rem]" />
              <p className="mt-2 text-xs font-medium text-neutral-600">Scan dengan aplikasi e-wallet atau m-banking</p>
            </div>
          )}
          {order.billerCode && <CopyRow label="Kode perusahaan (biller)" value={order.billerCode} />}
          {order.payNumber && <CopyRow label={order.method === 'mandiri' ? 'Kode bayar' : 'Nomor Virtual Account'} value={order.payNumber} />}
          <div className="flex items-center justify-between rounded-2xl border border-(--line) bg-(--ink)/50 px-5 py-4">
            <span className="text-sm text-(--muted)">Total bayar</span>
            <span className="lp-serif text-3xl font-extrabold text-(--gold-hi)">{rupiah(order.amount)}</span>
          </div>
        </div>

        {HOW_TO[order.method] && (
          <div className="mt-6">
            <p className="lp-mono text-[11px] tracking-[0.2em] text-(--gold) uppercase">Cara bayar</p>
            <ol className="mt-3 space-y-2 text-sm">
              {HOW_TO[order.method].map((step, i) => (
                <li key={step} className="flex gap-3">
                  <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-(--line-strong) text-[10px] text-(--gold-hi)">{i + 1}</span>
                  <span className="text-(--muted)">{step}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>

      <button type="button" onClick={check} disabled={checking} className="lp-btn lp-btn-ghost w-full justify-center !py-3.5 disabled:opacity-60">
        {checking ? 'Mengecek…' : 'Saya sudah bayar — cek status'}
      </button>
      <p className="text-center text-xs text-(--muted)">
        Halaman ini otomatis berubah begitu pembayaran diterima. Simpan link halaman ini untuk kembali.
        {help && (
          <>
            {' '}
            <a href={help} target="_blank" rel="noopener noreferrer" className="text-(--gold-hi) underline-offset-4 hover:underline">
              Butuh bantuan?
            </a>
          </>
        )}
      </p>
    </div>
  )
}
