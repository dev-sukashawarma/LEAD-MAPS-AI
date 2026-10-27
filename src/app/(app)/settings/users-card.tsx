'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useConfirm } from '@/components/confirm-dialog'

type User = { id: number; username: string; createdAt: string }

const inputClass =
  'w-full rounded-lg border border-slate-200 bg-paper px-3.5 py-2 text-sm focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-200'
const dateFormat = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })

/**
 * Extra logins for other businesses (e.g. Suka Shawarma). Each has its own leads, WhatsApp
 * numbers, chats, email, Telegram and settings. Shown to the admin only.
 */
export function UsersCard() {
  const [state, setState] = useState<{ admin: string | null; users: User[] } | null>(null)
  const [forbidden, setForbidden] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [resetFor, setResetFor] = useState<{ id: number; password: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const { dialog, confirm } = useConfirm()

  const load = useCallback(async () => {
    const res = await fetch('/api/users')
    if (res.status === 403) return setForbidden(true)
    if (res.ok) setState(await res.json())
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function call(url: string, init: RequestInit, done: string) {
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      setMessage(res.ok ? { ok: true, text: done } : { ok: false, text: data.error ?? 'Gagal, coba lagi.' })
      await load()
      return res.ok
    } finally {
      setBusy(false)
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault()
    const name = username.trim().toLowerCase()
    if (await call('/api/users', { method: 'POST', body: JSON.stringify({ username: name, password }) }, `Akun ${name} dibuat. Login dengan username dan password itu.`)) {
      setUsername('')
      setPassword('')
    }
  }

  async function resetPassword(e: FormEvent) {
    e.preventDefault()
    if (!resetFor) return
    if (await call(`/api/users/${resetFor.id}`, { method: 'PATCH', body: JSON.stringify({ password: resetFor.password }) }, 'Password diganti.')) {
      setResetFor(null)
    }
  }

  async function remove(user: User) {
    const ok = await confirm({
      title: `Hapus akun ${user.username}?`,
      message: 'Akun ini tidak bisa login lagi. Data lead, chat, dan pengaturannya tetap tersimpan di server dan kembali bisa dipakai bila akun dengan nama yang sama dibuat lagi.',
      confirmLabel: 'Hapus akun',
      danger: true,
    })
    if (ok) await call(`/api/users/${user.id}`, { method: 'DELETE' }, `Akun ${user.username} dihapus.`)
  }

  if (forbidden) return null
  if (!state) return <p className="text-xs text-slate-500">Memuat...</p>

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 p-4">
      {dialog}
      <ul className="divide-y divide-slate-100 text-sm">
        <li className="flex items-center justify-between gap-3 py-2.5 first:pt-0">
          <span>
            <b>{state.admin}</b> <span className="text-xs text-slate-500">· admin, data utama</span>
          </span>
        </li>
        {state.users.map((u) => (
          <li key={u.id} className="space-y-2 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                <b>{u.username}</b>{' '}
                <span className="text-xs text-slate-500">· data terpisah · dibuat {dateFormat.format(new Date(u.createdAt))}</span>
              </span>
              <span className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setResetFor(resetFor?.id === u.id ? null : { id: u.id, password: '' })}
                  className="rounded-lg px-2 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-50"
                >
                  Ganti password
                </button>
                <button type="button" onClick={() => remove(u)} disabled={busy} className="rounded-lg px-2 py-1.5 text-xs text-slate-400 hover:text-red-600">
                  Hapus
                </button>
              </span>
            </div>
            {resetFor?.id === u.id && (
              <form onSubmit={resetPassword} className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  autoComplete="new-password"
                  value={resetFor.password}
                  onChange={(e) => setResetFor({ id: u.id, password: e.target.value })}
                  placeholder="Password baru (min. 8 karakter)"
                  aria-label={`Password baru untuk ${u.username}`}
                  minLength={8}
                  required
                  autoFocus
                  className={`${inputClass} max-w-xs`}
                />
                <button type="submit" disabled={busy} className="rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-50">
                  Simpan
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>

      <form onSubmit={add} className="grid gap-2 border-t border-slate-100 pt-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="Username, mis. sukashawarma"
          aria-label="Username akun baru"
          autoComplete="off"
          required
          className={inputClass}
        />
        <span className="relative">
          <input
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (min. 8 karakter)"
            aria-label="Password akun baru"
            autoComplete="new-password"
            minLength={8}
            required
            className={`${inputClass} pr-16`}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            className="absolute top-1/2 right-2 -translate-y-1/2 rounded px-2 py-1 text-xs text-slate-500 hover:text-slate-800"
          >
            {showPassword ? 'Sembunyi' : 'Lihat'}
          </button>
        </span>
        <button type="submit" disabled={busy} className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-50">
          + Tambah akun
        </button>
      </form>
      {message && <p className={`text-xs ${message.ok ? 'text-emerald-600' : 'text-red-600'}`}>{message.text}</p>}
    </div>
  )
}
