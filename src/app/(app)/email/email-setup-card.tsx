'use client'

import { useCallback, useEffect, useState } from 'react'
import { pollWhileVisible } from '@/lib/poll'

type EmailStatus = {
  configured: boolean
  source: 'app' | 'env' | null
  from: string | null
  fromName: string | null
  authType: 'password' | 'google' | null
  googleAvailable: boolean
  lastCheckAt: number | null
  lastError: string | null
}

const timeFormat = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" width={18} height={18} aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.4-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.1-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  )
}

/** Connect the Email AI mailbox with one button, like linking WhatsApp with a QR code. */
export function EmailSetupCard() {
  const [status, setStatus] = useState<EmailStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Result of a Login dengan Google round trip, passed back in the URL once.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const googleError = params.get('google_error')
    if (googleError) setError(googleError === 'belum_dikonfigurasi' ? 'Login Google belum diaktifkan di server.' : googleError)
    if (googleError || params.get('google')) window.history.replaceState(null, '', window.location.pathname)
  }, [])

  const load = useCallback(
    () =>
      fetch('/api/email/status')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => data && setStatus(data))
        .catch(() => {}),
    [],
  )

  useEffect(() => {
    load()
    const stopPolling = pollWhileVisible(load, 15_000)
    return () => stopPolling()
  }, [load])

  async function disconnect() {
    setBusy(true)
    await fetch('/api/email/account', { method: 'DELETE' }).catch(() => {})
    await load()
    setBusy(false)
  }

  if (!status) return <section className="rounded-2xl bg-paper p-5 text-sm text-slate-500 shadow-sm">Memuat akun email...</section>

  if (status.configured) {
    return (
      <section className="flex flex-wrap items-start justify-between gap-3 rounded-2xl bg-paper p-5 shadow-sm">
        <div className="flex min-w-0 items-start gap-3">
          <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${status.lastError ? 'bg-red-500' : 'bg-emerald-500'}`} aria-hidden />
          <div className="min-w-0">
            <h2 className="font-semibold">Email terhubung{status.authType === 'google' ? ' lewat Google' : ''}</h2>
            <p className="truncate text-sm text-slate-600">
              Mengirim sebagai <b className="text-slate-800">{status.fromName ? `${status.fromName} <${status.from}>` : status.from}</b>
            </p>
            <p className="text-xs text-slate-500">
              {status.lastCheckAt
                ? `Kotak masuk dicek tiap menit · terakhir ${timeFormat.format(new Date(status.lastCheckAt))}`
                : 'Menunggu pengecekan kotak masuk pertama (tiap menit).'}
            </p>
            {status.lastError && (
              <p role="alert" className="mt-1 text-xs font-medium text-red-800">
                Gagal membaca kotak masuk: {status.lastError}
                {status.authType === 'google' && ' Klik Putuskan, lalu Login dengan Google lagi.'}
              </p>
            )}
          </div>
        </div>
        {status.source === 'app' ? (
          <button
            onClick={disconnect}
            disabled={busy}
            className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"
          >
            {busy ? 'Memutus...' : 'Putuskan'}
          </button>
        ) : (
          <span className="text-xs text-slate-500">Diatur di pengaturan server</span>
        )}
      </section>
    )
  }

  return (
    <section className="space-y-4 rounded-2xl bg-paper p-5 shadow-sm">
      <div className="flex items-start gap-3">
        <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-slate-400" aria-hidden />
        <div>
          <h2 className="font-semibold">Hubungkan email</h2>
          <p className="text-sm text-slate-500">
            Login dengan akun Google (Gmail atau Google Workspace). AI memakai email ini untuk mengirim penawaran dan membaca balasan lead.
          </p>
        </div>
      </div>

      {status.googleAvailable ? (
        <a
          href="/api/email/google/start"
          className="inline-flex items-center gap-3 rounded-xl border border-slate-200 bg-paper px-5 py-2.5 text-sm font-semibold text-slate-800 shadow-sm hover:bg-slate-50"
        >
          <GoogleLogo />
          Login dengan Google
        </a>
      ) : (
        <span
          aria-disabled
          className="inline-flex cursor-not-allowed items-center gap-3 rounded-xl border border-slate-200 px-5 py-2.5 text-sm font-semibold text-slate-400"
        >
          <GoogleLogo />
          Login dengan Google
        </span>
      )}

      {error && (
        <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
      <p className="text-xs text-slate-500">
        {status.googleAvailable
          ? 'Pilih akun, klik Izinkan, selesai. Kalau muncul peringatan “Google belum memverifikasi aplikasi ini”, klik Lanjutan → Buka.'
          : 'Login Google belum diaktifkan di server: isi GOOGLE_OAUTH_CLIENT_ID dan GOOGLE_OAUTH_CLIENT_SECRET di Coolify, lalu Deploy.'}
      </p>
    </section>
  )
}
