'use client'

import { useEffect, useState } from 'react'

type EmailStatus = {
  configured: boolean
  from: string | null
  fromName: string | null
  lastCheckAt: number | null
  lastError: string | null
}

const timeFormat = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

const ENV_EXAMPLE = `SMTP_HOST=smtp.hostinger.com
SMTP_PORT=465
SMTP_USER=maulana@pantaureview.com
SMTP_PASSWORD=<password email>
IMAP_HOST=imap.hostinger.com
IMAP_PORT=993
EMAIL_FROM_NAME=Maulana dari PantauReview`

/** Shows which mailbox Email AI uses, or how to set one up. */
export function EmailSetupCard() {
  const [status, setStatus] = useState<EmailStatus | null>(null)

  useEffect(() => {
    const load = () =>
      fetch('/api/email/status')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => data && setStatus(data))
        .catch(() => {})
    load()
    const timer = setInterval(load, 15_000)
    return () => clearInterval(timer)
  }, [])

  if (!status) return <section className="rounded-2xl bg-paper p-5 text-sm text-slate-500 shadow-sm">Memuat akun email...</section>

  if (!status.configured) {
    return (
      <section className="space-y-4 rounded-2xl bg-paper p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-slate-400" aria-hidden />
          <div>
            <h2 className="font-semibold">Akun email belum dipasang</h2>
            <p className="text-sm text-slate-500">
              AI mengirim email lewat SMTP dan membaca balasan lewat IMAP dari satu akun email. Pakai email dengan domain sendiri
              (misalnya dari Hostinger) supaya email penawaran tidak masuk spam.
            </p>
          </div>
        </div>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>Buat akun email di hosting/domain-mu, lalu catat server SMTP dan IMAP-nya.</li>
          <li>
            Di Coolify, buka resource ini → <b>Environment Variables</b>, tambahkan baris di bawah (ganti dengan data akunmu).
          </li>
          <li>
            Klik <b>Deploy</b>. Halaman ini otomatis menampilkan akun yang terhubung.
          </li>
        </ol>
        <pre className="overflow-x-auto rounded-xl bg-slate-100 p-3 text-xs leading-relaxed text-slate-700">{ENV_EXAMPLE}</pre>
        <p className="text-xs text-slate-500">
          Port 465 dan 993 memakai SSL. Kalau penyedia emailmu memakai port 587, isi <code className="font-mono">SMTP_PORT=587</code>.
          Login IMAP otomatis sama dengan SMTP; isi <code className="font-mono">IMAP_USER</code>/<code className="font-mono">IMAP_PASSWORD</code>{' '}
          hanya kalau berbeda.
        </p>
      </section>
    )
  }

  return (
    <section className="flex flex-wrap items-start justify-between gap-3 rounded-2xl bg-paper p-5 shadow-sm">
      <div className="flex items-start gap-3">
        <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${status.lastError ? 'bg-red-500' : 'bg-emerald-500'}`} aria-hidden />
        <div>
          <h2 className="font-semibold">Akun email terhubung</h2>
          <p className="text-sm text-slate-600">
            Mengirim sebagai <b className="text-slate-800">{status.fromName ? `${status.fromName} <${status.from}>` : status.from}</b>
          </p>
          <p className="text-xs text-slate-500">
            {status.lastCheckAt
              ? `Kotak masuk dicek tiap menit · terakhir ${timeFormat.format(new Date(status.lastCheckAt))}`
              : 'Kotak masuk belum dicek; worker mengecek tiap menit.'}
          </p>
          {status.lastError && (
            <p role="alert" className="mt-1 text-xs font-medium text-red-800">
              Gagal membaca kotak masuk: {status.lastError}. Cek IMAP_HOST, port dan password di Coolify.
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
