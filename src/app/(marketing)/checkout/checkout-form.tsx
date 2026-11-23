'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { validateBuyer, type BuyerErrors, type BuyerFields } from '@/lib/payments/buyer'
import { PAYMENT_METHODS, type PaymentMethod, type PaymentMethodId } from '@/lib/payments/methods'
import { PRODUCT, rupiah } from '../sales'

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      {hint && <p className="mt-0.5 text-xs text-(--muted)">{hint}</p>}
      <div className="mt-2">{children}</div>
      {error && <p className="mt-1.5 text-xs font-medium text-red-400">{error}</p>}
    </div>
  )
}

const inputClass = (invalid: boolean) =>
  `w-full rounded-xl border bg-(--ink)/70 px-4 py-3 text-[15px] text-(--text) placeholder:text-(--muted)/60 outline-none transition focus:border-(--gold) focus:ring-4 focus:ring-(--gold)/15 ${
    invalid ? 'border-red-400/80' : 'border-(--line-strong)'
  }`

function Spinner() {
  return <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-(--gold)/30 border-t-(--gold-hi)" />
}

function MethodRow({ m, busy, disabled, onPick }: { m: PaymentMethod; busy: boolean; disabled: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={disabled}
      className="group flex w-full items-center gap-4 rounded-2xl border border-(--line-strong) bg-(--ink)/60 px-4 py-3 text-left transition hover:border-(--gold) hover:bg-(--gold)/[0.06] focus-visible:border-(--gold) focus-visible:outline-none disabled:cursor-wait disabled:opacity-60"
    >
      <span className="grid h-11 w-[5.5rem] shrink-0 place-items-center rounded-lg bg-white px-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={m.icon} alt="" className="max-h-8 max-w-full object-contain" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{m.label}</span>
        {m.note && <span className="mt-0.5 block text-xs leading-snug text-(--muted)">{m.note}</span>}
      </span>
      {busy ? <Spinner /> : <span className="text-(--muted) transition group-hover:translate-x-0.5 group-hover:text-(--gold-hi)">›</span>}
    </button>
  )
}

/** "Pilih metode pembayaran": creates the order with the chosen method, then opens its payment page. */
function PaymentModal({ fields, onClose }: { fields: BuyerFields; onClose: () => void }) {
  const router = useRouter()
  const [busy, setBusy] = useState<PaymentMethodId | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [busy, onClose])

  async function pick(method: PaymentMethodId) {
    setBusy(method)
    setError(null)
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...fields, method }),
      })
      const data = (await res.json().catch(() => ({}))) as { order?: { code: string }; error?: string }
      if (!res.ok || !data.order) throw new Error(data.error || 'Gagal membuat pembayaran, coba lagi.')
      router.push(`/checkout/bayar/${data.order.code}`)
    } catch (err) {
      setError((err as Error).message)
      setBusy(null)
    }
  }

  const group = (g: PaymentMethod['group']) =>
    PAYMENT_METHODS.filter((m) => m.group === g).map((m) => (
      <MethodRow key={m.id} m={m} busy={busy === m.id} disabled={busy !== null} onPick={() => pick(m.id)} />
    ))

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="pay-title">
      <button type="button" aria-label="Tutup" onClick={() => !busy && onClose()} className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
      <div className="lp-pop relative max-h-[92svh] w-full overflow-y-auto rounded-t-[28px] border border-(--line-strong) bg-(--ink-2) p-6 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)] sm:max-w-lg sm:rounded-[28px] sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="pay-title" className="text-2xl font-extrabold tracking-[-0.02em]">
              Pilih metode pembayaran
            </h2>
            <p className="mt-1 text-(--muted)">
              Total bayar <span className="text-lg font-extrabold text-(--gold-hi)">{rupiah(PRODUCT.price)}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => !busy && onClose()}
            aria-label="Tutup"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-(--line-strong) text-(--muted) transition hover:text-(--text)"
          >
            ✕
          </button>
        </div>

        {error && <p className="mt-5 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">{error}</p>}

        <p className="lp-mono mt-6 mb-3 text-[11px] tracking-[0.2em] text-(--gold) uppercase">Scan QR</p>
        <div className="space-y-2.5">{group('qr')}</div>
        <p className="lp-mono mt-6 mb-3 text-[11px] tracking-[0.2em] text-(--gold) uppercase">Transfer bank / Virtual Account</p>
        <div className="space-y-2.5">{group('va')}</div>

        <p className="mt-6 text-center text-xs text-(--muted)">🔒 Pembayaran diproses aman oleh iPaymu & Midtrans.</p>
      </div>
    </div>
  )
}

export function CheckoutForm() {
  const [fields, setFields] = useState<BuyerFields>({ name: '', email: '', phone: '' })
  const [errors, setErrors] = useState<BuyerErrors>({})
  const [submitted, setSubmitted] = useState(false)
  const [choosing, setChoosing] = useState(false)

  const set = (key: keyof BuyerFields) => (e: { target: { value: string } }) => {
    const next = { ...fields, [key]: e.target.value }
    setFields(next)
    // Re-check as they type once they have tried to submit.
    if (submitted) setErrors(validateBuyer(next))
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSubmitted(true)
    const found = validateBuyer(fields)
    setErrors(found)
    if (Object.keys(found).length === 0) setChoosing(true)
  }

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="rounded-[28px] border border-(--line) bg-[linear-gradient(180deg,rgba(255,255,255,0.03),transparent_50%),var(--ink-2)] p-6 sm:p-8"
    >
      <h2 className="text-xl font-extrabold tracking-[-0.01em]">Data pembeli</h2>
      <p className="mt-1 text-sm text-(--muted)">Isi sekali saja, kurang dari 1 menit.</p>

      <div className="mt-7 space-y-5">
        <Field id="name" label="Nama lengkap" error={errors.name}>
          <input id="name" autoComplete="name" value={fields.name} onChange={set('name')} placeholder="Nama lengkapmu" className={inputClass(Boolean(errors.name))} />
        </Field>
        <Field id="email" label="Email" hint="Pastikan aktif, dipakai untuk pengiriman akses." error={errors.email}>
          <input id="email" type="email" autoComplete="email" inputMode="email" value={fields.email} onChange={set('email')} placeholder="nama@email.com" className={inputClass(Boolean(errors.email))} />
        </Field>
        <Field id="phone" label="Nomor WhatsApp" hint="Untuk konfirmasi pembayaran & bantuan instalasi." error={errors.phone}>
          <input id="phone" type="tel" autoComplete="tel" inputMode="tel" value={fields.phone} onChange={set('phone')} placeholder="0812xxxxxxxx" className={inputClass(Boolean(errors.phone))} />
        </Field>
      </div>

      {/* Order summary */}
      <div className="mt-8 rounded-2xl border border-(--line) bg-(--ink)/50 p-5 text-sm">
        <p className="lp-mono text-[11px] tracking-[0.2em] text-(--gold) uppercase">Ringkasan pesanan</p>
        <div className="mt-4 flex items-start justify-between gap-4">
          <div>
            <p className="font-semibold">{PRODUCT.name}</p>
            <p className="text-xs text-(--muted)">{PRODUCT.edition}</p>
          </div>
          <div className="text-right">
            <p className="text-xs text-(--muted) line-through">{rupiah(PRODUCT.normalPrice)}</p>
            <p className="font-semibold">{rupiah(PRODUCT.price)}</p>
          </div>
        </div>
        <div className="mt-4 flex items-center justify-between border-t border-(--line) pt-4">
          <span className="font-semibold">Total</span>
          <span className="lp-serif text-3xl font-extrabold text-(--gold-hi)">{rupiah(PRODUCT.price)}</span>
        </div>
      </div>

      <button type="submit" className="lp-btn lp-btn-gold mt-6 w-full justify-center !py-4 text-base">
        Lanjut bayar
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </button>

      <div className="mt-5 flex flex-wrap items-center justify-center gap-2" aria-label="Metode pembayaran yang tersedia">
        {PAYMENT_METHODS.map((m) => (
          <span key={m.id} className="grid h-7 w-12 place-items-center rounded-md bg-white px-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={m.icon} alt={m.label} className="max-h-5 max-w-full object-contain" />
          </span>
        ))}
      </div>
      <p className="mt-3 text-center text-xs text-(--muted)">QRIS & transfer bank · Akses aktif otomatis setelah pembayaran terkonfirmasi.</p>

      {choosing && <PaymentModal fields={fields} onClose={() => setChoosing(false)} />}
    </form>
  )
}
