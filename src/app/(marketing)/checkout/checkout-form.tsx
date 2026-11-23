'use client'

import { useState, type FormEvent, type ReactNode } from 'react'
import { PRODUCT, rupiah, SELLER_WHATSAPP } from '../sales'

type Fields = { name: string; email: string; phone: string }
type Errors = Partial<Record<keyof Fields, string>>

/** "0812-3456 7890" or "+62 812..." → "6281234567890"; null when it is not a phone number. */
function normalizePhone(input: string): string | null {
  let digits = input.replace(/\D/g, '')
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`
  else if (digits.startsWith('8')) digits = `62${digits}`
  return /^\d{10,15}$/.test(digits) ? digits : null
}

function validate(f: Fields): Errors {
  const errors: Errors = {}
  if (f.name.trim().length < 2) errors.name = 'Isi nama lengkapmu'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) errors.email = 'Alamat email belum benar'
  if (!normalizePhone(f.phone)) errors.phone = 'Nomor WhatsApp belum benar, contoh 0812xxxxxxxx'
  return errors
}

function orderMessage(f: Fields): string {
  return [
    `Halo Admin, saya mau order *${PRODUCT.name}* (${PRODUCT.edition}).`,
    '',
    `Nama: ${f.name.trim()}`,
    `Email: ${f.email.trim()}`,
    `WhatsApp: ${f.phone.trim()}`,
    `Total: ${rupiah(PRODUCT.price)}`,
    '',
    'Mohon info cara pembayarannya ya. Terima kasih!',
  ].join('\n')
}

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string
  label: string
  hint?: string
  error?: string
  children: ReactNode
}) {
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
    invalid ? 'border-red-400/70' : 'border-(--line-strong)'
  }`

export function CheckoutForm() {
  const [fields, setFields] = useState<Fields>({ name: '', email: '', phone: '' })
  const [errors, setErrors] = useState<Errors>({})
  const [submitted, setSubmitted] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const set = (key: keyof Fields) => (e: { target: { value: string } }) => {
    const next = { ...fields, [key]: e.target.value }
    setFields(next)
    // Re-check as they type once they have tried to submit.
    if (submitted) setErrors(validate(next))
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSubmitted(true)
    const found = validate(fields)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    if (!SELLER_WHATSAPP) {
      setNotice('Nomor WhatsApp admin belum diatur. Silakan hubungi kami lewat halaman utama.')
      return
    }
    setNotice('WhatsApp terbuka di tab baru. Kirim pesannya, admin akan membalas dengan detail pembayaran.')
    window.open(`https://wa.me/${SELLER_WHATSAPP}?text=${encodeURIComponent(orderMessage(fields))}`, '_blank', 'noopener')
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
          <input id="name" autoComplete="name" value={fields.name} onChange={set('name')} placeholder="Nama sesuai rekening/e-wallet" className={inputClass(Boolean(errors.name))} />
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

      {notice && (
        <p role="status" className="mt-4 rounded-xl border border-(--green)/30 bg-(--green)/10 px-4 py-3 text-sm text-(--text)">
          {notice}
        </p>
      )}

      <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-xs text-(--muted)">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="4" y="11" width="16" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
        Pesananmu diteruskan ke admin lewat WhatsApp untuk detail pembayaran.
      </p>
    </form>
  )
}
