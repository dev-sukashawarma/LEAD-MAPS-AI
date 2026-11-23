'use client'

import { useState, type FormEvent } from 'react'
import { MapPinIcon } from '@/components/icons'

// Only follow same-site relative paths after login (no open redirect).
function safeNext(): string {
  const next = new URLSearchParams(window.location.search).get('next')
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard'
}

const inputClass =
  'w-full rounded-xl border border-slate-200 bg-paper px-4 py-3 text-sm outline-none transition focus:border-amber-400 focus:ring-4 focus:ring-amber-100'

export default function LoginPage() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
    if (res.ok) {
      window.location.assign(safeNext())
      return
    }
    const data = await res.json().catch(() => ({}))
    setError(data.error ?? 'Login gagal')
    setLoading(false)
  }

  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <section className="relative hidden overflow-hidden bg-sidebar p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-2 text-lg font-bold tracking-tight">
          <div className="flex flex-col">
            <span className="leading-tight">Bot Pencari Buyer</span>
            <span className="text-[10px] font-mono text-stone-400">bot24jam.com</span>
          </div>
        </div>
        <div className="relative z-10 max-w-md space-y-4">
          <h1 className="text-4xl font-bold leading-tight">
            Bisnis jalan 24 jam, <span className="text-amber-400">tanpa nambah orang.</span>
          </h1>
          <p className="text-sm text-stone-400">
            Cari calon pembeli dari Google Maps otomatis, validasi nomor WhatsApp, lalu jalankan
            outreach dan balasan cerdas 24 jam dengan AI.
          </p>
        </div>
        <p className="text-xs text-stone-500">© Bot Pencari Buyer · bot24jam.com</p>
        <div className="absolute -right-24 -bottom-24 h-96 w-96 rounded-full bg-amber-500/20 blur-3xl" />
        <div className="absolute top-1/3 -right-10 h-56 w-56 rounded-full border-[28px] border-amber-500/30" />
      </section>

      <section className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2 font-bold lg:hidden">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-amber-500 text-white">
                <MapPinIcon />
              </span>
              LeadMap-AI
            </div>
            <h2 className="text-2xl font-bold">Masuk</h2>
            <p className="text-sm text-slate-500">Masuk untuk mengelola lead dan kampanye kamu.</p>
          </div>

          <label className="block space-y-1.5 text-sm font-medium">
            <span>Username</span>
            <input
              className={inputClass}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              autoFocus
              required
            />
          </label>
          <label className="block space-y-1.5 text-sm font-medium">
            <span>Password</span>
            <input
              className={inputClass}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </label>

          {error && (
            <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-amber-500 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-600 disabled:opacity-60"
          >
            {loading ? 'Memproses...' : 'Masuk'}
          </button>

          <details className="group text-sm text-slate-500">
            <summary className="cursor-pointer list-none text-center font-medium text-amber-700 hover:underline">
              Lupa password?
            </summary>
            <div className="mt-3 space-y-2 rounded-xl bg-amber-50 p-4 text-left text-slate-600">
              <p>
                <b>Aplikasi desktop:</b> klik kanan ikon Bot Pencari Buyer di tray (pojok kanan bawah, dekat jam) →{' '}
                <b>Ganti password</b>. Tidak perlu password lama, dan data tetap aman.
              </p>
              <p>Atau klik dua kali ikon itu untuk langsung masuk tanpa password.</p>
            </div>
          </details>
        </form>
      </section>
    </main>
  )
}
