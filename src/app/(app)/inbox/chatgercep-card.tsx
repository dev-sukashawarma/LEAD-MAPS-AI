'use client'

import { useCallback, useEffect, useState } from 'react'
import { useConfirm } from '@/components/confirm-dialog'
import type { ChatgercepView } from '@/lib/chatgercep/connection'
import { pollWhileVisible } from '@/lib/poll'

const API = '/api/chatgercep/connection'
const secondaryClass = 'rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50'
const inputClass =
  'w-full rounded-xl border border-slate-200 bg-paper px-3.5 py-2 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100'

/** Connects ChatGercep, which answers the leads of one number over its linked device instead of the AI here. Admin only: other logins see nothing. */
export function ChatgercepCard() {
  const [view, setView] = useState<ChatgercepView | null>(null)
  const [busy, setBusy] = useState<'connect' | 'check' | 'disconnect' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [key, setKey] = useState('')
  // Connected already, but the form is open to put in another key.
  const [replacing, setReplacing] = useState(false)
  const { dialog, confirm } = useConfirm()

  // False when this login may not use the feature.
  const load = useCallback(async (method: 'GET' | 'POST') => {
    try {
      const res = await fetch(API, { method })
      if (res.ok) setView(await res.json())
      return res.status !== 403
    } catch {
      // Offline for a moment: the next look tries again.
      return true
    }
  }, [])

  // Shows what is saved at once, asks ChatGercep whether the number is ready, then follows what the worker reports.
  useEffect(() => {
    let stopPolling: (() => void) | undefined
    let closed = false
    load('GET').then((allowed) => {
      if (!allowed || closed) return
      load('POST')
      stopPolling = pollWhileVisible(() => load('GET'), 15_000)
    })
    return () => {
      closed = true
      stopPolling?.()
    }
  }, [load])

  async function call(what: NonNullable<typeof busy>, method: string, body?: unknown): Promise<boolean> {
    setBusy(what)
    setError(null)
    try {
      const res = await fetch(API, {
        method,
        ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      })
      const data = (await res.json().catch(() => ({}))) as ChatgercepView & { error?: string | null }
      if (res.ok) setView(data)
      else setError(data.error ?? 'Gagal, coba lagi.')
      return res.ok
    } catch {
      setError('Koneksi terputus, coba lagi.')
      return false
    } finally {
      setBusy(null)
    }
  }

  function closeForm() {
    setReplacing(false)
    setKey('')
    setUrl(null)
    setError(null)
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault()
    if (await call('connect', 'PUT', { url: url ?? view?.url, key: key.trim() })) closeForm()
  }

  async function disconnect() {
    const ok = await confirm({
      title: 'Putuskan ChatGercep?',
      message:
        'Chat yang sudah diserahkan tetap dijawab ChatGercep, tapi tidak bisa lagi dijeda dari sini. Lead baru yang kamu hubungi setelah ini dijawab AI di aplikasi ini lewat SendWia. Matikan juga bot nomor ini di ChatGercep, supaya lead baru tidak dijawab dua kali.',
      confirmLabel: 'Putuskan',
      danger: true,
    })
    if (ok) await call('disconnect', 'DELETE')
  }

  if (!view) return null

  const problem = view.connected && (view.accountId === null || view.error !== null)

  return (
    <section className="space-y-4 rounded-2xl bg-paper p-5 shadow-sm">
      {dialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[15rem] flex-1">
          <h2 className="flex items-center gap-2 font-semibold">
            <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${!view.connected ? 'bg-slate-300' : problem ? 'bg-amber-400' : 'bg-emerald-500'}`} />
            Balasan oleh ChatGercep
          </h2>
          <p className="text-sm text-slate-500">
            {view.connected
              ? 'Template pembuka tetap lewat SendWia. Balasan lead dijawab ChatGercep dari perangkat tertaut nomor ini, tanpa biaya SendWia.'
              : 'Opsional. Kalau nomormu juga tertaut di ChatGercep, balasan lead bisa dijawab bot di sana, tanpa biaya SendWia.'}
          </p>
        </div>
        {view.connected && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => call('check', 'POST')} disabled={busy !== null} className={secondaryClass}>
              {busy === 'check' ? 'Mengecek...' : 'Cek ulang'}
            </button>
            {!replacing && (
              <button type="button" onClick={() => setReplacing(true)} disabled={busy !== null} className={secondaryClass}>
                Ganti kunci
              </button>
            )}
            <button
              type="button"
              onClick={disconnect}
              disabled={busy !== null}
              className="rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
            >
              {busy === 'disconnect' ? 'Memutuskan...' : 'Putuskan'}
            </button>
          </div>
        )}
      </div>

      {view.connected && (
        <div className="space-y-1 rounded-xl border border-slate-200 px-4 py-3 text-xs break-words text-slate-600">
          <p>
            Nomor: <b className="text-slate-800">+{view.wa}</b>
            {view.label && ` (${view.label})`}
          </p>
          <p>
            Alamat: <span className="text-slate-800">{view.url}</span>
          </p>
          <p>
            Kunci: <span className="font-mono text-slate-800">{view.keyHint ?? 'tidak terbaca'}</span>
          </p>
        </div>
      )}
      {view.connected && view.accountId === null && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">
          <b>Belum dipakai.</b> Nomor ini tidak ada di antara nomor SendWia yang terhubung, jadi semua lead masih dijawab AI di aplikasi ini. Pakai kunci dari nomor yang sama.
        </p>
      )}
      {view.connected && view.error && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs break-words text-amber-800">
          <b>Belum siap.</b> {view.error.replace(/\.?$/, '.')} Template pembuka dari nomor ini menunggu sampai ChatGercep siap menjawab.
        </p>
      )}

      {(!view.connected || replacing) && (
        <form onSubmit={connect} className="space-y-3 rounded-xl border border-dashed border-slate-200 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs font-medium text-slate-600">
              Alamat ChatGercep
              <input value={url ?? view.url} onChange={(e) => setUrl(e.target.value)} placeholder="https://chatgercep.com" inputMode="url" maxLength={200} className={inputClass} />
            </label>
            <label className="block space-y-1 text-xs font-medium text-slate-600">
              Kunci sambungan
              <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="cgk_..." className={inputClass} />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={busy !== null || !key.trim() || !(url ?? view.url).trim()}
              className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
            >
              {busy === 'connect' ? 'Memeriksa...' : 'Hubungkan'}
            </button>
            {replacing && (
              <button type="button" onClick={closeForm} className="px-2 py-2 text-sm text-slate-500 hover:text-slate-800">
                Batal
              </button>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Kuncinya dibuat di ChatGercep, halaman nomor yang sama, kartu &quot;Sambungan aplikasi pengirim template&quot;. Kunci disimpan terenkripsi.
          </p>
        </form>
      )}

      {error && <p className="text-sm break-words text-red-600">{error}</p>}
    </section>
  )
}
