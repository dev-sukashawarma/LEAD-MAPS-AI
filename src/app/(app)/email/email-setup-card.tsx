'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'

type EmailStatus = {
  configured: boolean
  source: 'app' | 'env' | null
  from: string | null
  fromName: string | null
  authType: 'password' | 'google' | null
  googleAvailable: boolean
  smtpHost: string | null
  imapHost: string | null
  lastCheckAt: number | null
  lastError: string | null
}

const timeFormat = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

const inputClass =
  'w-full rounded-xl border border-slate-200 bg-paper px-3.5 py-2.5 text-sm outline-none transition placeholder:text-slate-400 focus:border-amber-400 focus:ring-4 focus:ring-amber-100'

/** Connect a mailbox with its address and password, like linking WhatsApp with a QR code. */
export function EmailSetupCard() {
  const [status, setStatus] = useState<EmailStatus | null>(null)
  const [address, setAddress] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [fromName, setFromName] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const [smtpHost, setSmtpHost] = useState('')
  const [smtpPort, setSmtpPort] = useState('465')
  const [imapHost, setImapHost] = useState('')
  const [imapPort, setImapPort] = useState('993')
  const [busy, setBusy] = useState<'connect' | 'disconnect' | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Result of a Login dengan Google round trip, passed back in the URL once.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const googleError = params.get('google_error')
    if (googleError) setError(googleError === 'belum_dikonfigurasi' ? 'Login Google belum dikonfigurasi di server.' : googleError)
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
    const timer = setInterval(load, 15_000)
    return () => clearInterval(timer)
  }, [load])

  async function connect(e: FormEvent) {
    e.preventDefault()
    setBusy('connect')
    setError(null)
    try {
      const res = await fetch('/api/email/account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address,
          password,
          fromName: fromName || null,
          ...(advanced && smtpHost ? { smtpHost, smtpPort: Number(smtpPort) || 465 } : {}),
          ...(advanced && imapHost ? { imapHost, imapPort: Number(imapPort) || 993 } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error ?? 'Gagal menghubungkan email')
        return
      }
      setPassword('')
      await load()
    } catch {
      setError('Koneksi terputus, coba lagi.')
    } finally {
      setBusy(null)
    }
  }

  async function disconnect() {
    setBusy('disconnect')
    await fetch('/api/email/account', { method: 'DELETE' }).catch(() => {})
    await load()
    setBusy(null)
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
              </p>
            )}
          </div>
        </div>
        {status.source === 'app' ? (
          <button
            onClick={disconnect}
            disabled={busy !== null}
            className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"
          >
            {busy === 'disconnect' ? 'Memutus...' : 'Putuskan'}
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
            Masukkan alamat email dan password-nya. Server email dicari otomatis, lalu AI memakai email ini untuk mengirim penawaran dan
            membaca balasan lead.
          </p>
        </div>
      </div>

      {status.googleAvailable && (
        <div className="space-y-3">
          <a
            href="/api/email/google/start"
            className="inline-flex items-center gap-3 rounded-xl border border-slate-200 bg-paper px-5 py-2.5 text-sm font-semibold text-slate-800 shadow-sm hover:bg-slate-50"
          >
            <svg viewBox="0 0 48 48" width={18} height={18} aria-hidden>
              <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
              <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
              <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.4-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
              <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.1-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
            </svg>
            Login dengan Google
          </a>
          <p className="text-xs text-slate-500">
            Untuk Gmail atau Google Workspace: pilih akun, klik Izinkan, selesai. Kalau muncul peringatan “Google belum memverifikasi aplikasi
            ini”, klik <b>Lanjutan</b> → <b>Buka</b>.
          </p>
          <div className="flex items-center gap-3 text-xs text-slate-400">
            <span className="h-px flex-1 bg-slate-200" />
            atau pakai alamat & password (email domain sendiri)
            <span className="h-px flex-1 bg-slate-200" />
          </div>
        </div>
      )}

      <form onSubmit={connect} className="space-y-3">
        <div className="grid gap-3 md:grid-cols-3">
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Alamat email</span>
            <input
              type="email"
              required
              autoComplete="username"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="nama@usahamu.com"
              className={inputClass}
            />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Password email</span>
            <span className="relative block">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password atau App Password"
                className={`${inputClass} pr-11`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                aria-pressed={showPassword}
                className="absolute top-1/2 right-2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z" />
                  <circle cx="12" cy="12" r="3" />
                  {showPassword && <path d="m4 4 16 16" />}
                </svg>
              </button>
            </span>
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">
              Nama pengirim <span className="font-normal text-slate-400">(opsional)</span>
            </span>
            <input
              value={fromName}
              onChange={(e) => setFromName(e.target.value)}
              placeholder="Maulana dari PantauReview"
              maxLength={100}
              className={inputClass}
            />
          </label>
        </div>

        <button type="button" onClick={() => setAdvanced((v) => !v)} className="text-xs font-semibold text-amber-600 hover:text-amber-700">
          {advanced ? 'Sembunyikan pengaturan server' : 'Pengaturan server (opsional)'}
        </button>
        {advanced && (
          <div className="grid gap-3 rounded-xl border border-dashed border-slate-200 p-3 sm:grid-cols-[minmax(0,1fr)_6rem_minmax(0,1fr)_6rem]">
            <input value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="Server SMTP" aria-label="Server SMTP" className={inputClass} />
            <input value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} inputMode="numeric" aria-label="Port SMTP" className={inputClass} />
            <input value={imapHost} onChange={(e) => setImapHost(e.target.value)} placeholder="Server IMAP" aria-label="Server IMAP" className={inputClass} />
            <input value={imapPort} onChange={(e) => setImapPort(e.target.value)} inputMode="numeric" aria-label="Port IMAP" className={inputClass} />
            <p className="text-[11px] text-slate-500 sm:col-span-4">
              Isi hanya kalau deteksi otomatis gagal. Lihat nama server di panel hosting emailmu (biasanya SMTP 465 dan IMAP 993).
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={busy !== null}
            className="rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50"
          >
            {busy === 'connect' ? 'Menghubungkan...' : 'Hubungkan email'}
          </button>
          {busy === 'connect' && <span className="text-xs text-slate-500">Mencari server dan mencoba login, bisa sampai 30 detik.</span>}
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">
            {error}
          </p>
        )}
        <p className="text-xs text-slate-500">
          Gmail, Yahoo dan iCloud butuh <b>App Password</b> (bukan password biasa). Disarankan memakai email dengan domain usaha sendiri
          supaya email penawaran tidak masuk spam. Password disimpan terenkripsi.
        </p>
      </form>
    </section>
  )
}
