'use client'

import { useCallback, useEffect, useState } from 'react'
import { useConfirm } from '@/components/confirm-dialog'

export type WaAccountView = {
  id: number
  name: string
  label: string | null
  phone: string | null
  status: 'disconnected' | 'connecting' | 'qr' | 'connected'
  error: string | null
  pendingCommand: 'connect' | 'logout' | null
  qr: string | null
}

const STATUS_DOT: Record<WaAccountView['status'], string> = {
  connected: 'bg-emerald-500',
  disconnected: 'bg-slate-300',
  connecting: 'bg-amber-400',
  qr: 'bg-amber-400',
}

/** All WhatsApp numbers linked by QR: scan, rename, disconnect, add or remove. */
export function WaAccountsCard() {
  const [accounts, setAccounts] = useState<WaAccountView[] | null>(null)
  const [busy, setBusy] = useState<number | 'add' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [newLabel, setNewLabel] = useState('')
  const [adding, setAdding] = useState(false)
  // When a command has waited long, the worker is probably not running.
  const [waitingSince, setWaitingSince] = useState<number | null>(null)
  // The number being renamed, edited in place.
  const [editing, setEditing] = useState<{ id: number; value: string } | null>(null)
  const { dialog, confirm } = useConfirm()

  const load = useCallback(async () => {
    const res = await fetch('/api/wa-accounts')
    if (res.ok) setAccounts(await res.json())
  }, [])

  const fast = Boolean(accounts?.some((a) => a.status === 'qr' || a.status === 'connecting'))
  useEffect(() => {
    load()
    const timer = setInterval(load, fast ? 2000 : 8000)
    return () => clearInterval(timer)
  }, [load, fast])

  const pending = Boolean(accounts?.some((a) => a.pendingCommand))
  useEffect(() => {
    setWaitingSince((t) => (pending ? (t ?? Date.now()) : null))
  }, [pending])

  async function call(id: number | 'add', url: string, init: RequestInit) {
    setBusy(id)
    setError(null)
    try {
      const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) setError(data.error ?? 'Gagal, coba lagi.')
      await load()
      return res.ok
    } finally {
      setBusy(null)
    }
  }

  async function command(account: WaAccountView, action: 'connect' | 'logout') {
    if (action === 'logout' && account.status === 'connected') {
      const ok = await confirm({
        title: `Putuskan ${account.name}?`,
        message: 'Chat di nomor ini berhenti dibalas AI sampai kamu scan QR-nya lagi.',
        confirmLabel: 'Putuskan',
        danger: true,
      })
      if (!ok) return
    }
    await call(account.id, `/api/wa-accounts/${account.id}`, { method: 'POST', body: JSON.stringify({ action }) })
  }

  async function saveName(e: React.FormEvent) {
    e.preventDefault()
    if (!editing) return
    const { id, value } = editing
    if (await call(id, `/api/wa-accounts/${id}`, { method: 'PATCH', body: JSON.stringify({ label: value.trim() || null }) })) setEditing(null)
  }

  async function remove(account: WaAccountView) {
    const ok = await confirm({
      title: `Hapus ${account.name}?`,
      message: 'Nomor ini dikeluarkan dari LeadMap-AI, dan chat-nya pindah ke nomor pertama yang terhubung.',
      confirmLabel: 'Hapus nomor',
      danger: true,
    })
    if (!ok) return
    await call(account.id, `/api/wa-accounts/${account.id}`, { method: 'DELETE' })
  }

  async function add(e: React.FormEvent) {
    e.preventDefault()
    if (await call('add', '/api/wa-accounts', { method: 'POST', body: JSON.stringify({ label: newLabel.trim() || null }) })) {
      setNewLabel('')
      setAdding(false)
    }
  }

  if (!accounts) return <section className="h-24 animate-pulse rounded-2xl bg-paper shadow-sm" />

  const connected = accounts.filter((a) => a.status === 'connected').length
  const workerSlow = waitingSince !== null && Date.now() - waitingSince > 20_000

  return (
    <section className="space-y-4 rounded-2xl bg-paper p-5 shadow-sm">
      {dialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Nomor WhatsApp</h2>
          <p className="text-sm text-slate-500">
            {connected > 0
              ? `${connected} dari ${accounts.length} nomor terhubung. Setiap chat dibalas dari nomor yang dipakai lead.`
              : 'Belum ada nomor yang terhubung. Klik Hubungkan lalu scan QR-nya dari HP.'}
          </p>
        </div>
        {!adding && (
          <button
            onClick={() => setAdding(true)}
            className="rounded-xl border border-amber-500 px-4 py-2 text-sm font-semibold text-amber-700 hover:bg-amber-50"
          >
            + Tambah nomor
          </button>
        )}
      </div>

      {adding && (
        <form onSubmit={add} className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-slate-200 p-3">
          <input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder='Nama nomor, misalnya "CS 2" (opsional)'
            aria-label="Nama nomor baru"
            maxLength={40}
            autoFocus
            className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-paper px-3.5 py-2 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
          />
          <button
            type="submit"
            disabled={busy === 'add'}
            className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
          >
            {busy === 'add' ? 'Menyiapkan QR...' : 'Tambah & tampilkan QR'}
          </button>
          <button type="button" onClick={() => setAdding(false)} className="px-2 py-2 text-sm text-slate-500 hover:text-slate-800">
            Batal
          </button>
        </form>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}
      {workerSlow && <p className="text-sm text-red-600">Worker belum merespons. Pastikan worker berjalan.</p>}

      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
        {accounts.map((a) => (
          <li key={a.id} className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                {editing?.id === a.id ? (
                  <form onSubmit={saveName} className="flex flex-wrap items-center gap-2">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_DOT[a.status]}`} />
                    <input
                      value={editing.value}
                      onChange={(e) => setEditing({ id: a.id, value: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key !== 'Escape') return
                        e.stopPropagation() // close the editor, not the panel
                        setEditing(null)
                      }}
                      placeholder={a.phone ?? 'Nama nomor'}
                      aria-label={`Nama untuk ${a.name}`}
                      maxLength={40}
                      autoFocus
                      className="w-44 rounded-lg border border-slate-200 bg-paper px-3 py-1.5 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
                    />
                    <button
                      type="submit"
                      disabled={busy === a.id}
                      className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
                    >
                      Simpan
                    </button>
                    <button type="button" onClick={() => setEditing(null)} className="px-1.5 py-1.5 text-xs text-slate-500 hover:text-slate-800">
                      Batal
                    </button>
                  </form>
                ) : (
                  <p className="flex items-center gap-2 text-sm font-semibold">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_DOT[a.status]}`} />
                    <span className="truncate">{a.name}</span>
                    <button
                      onClick={() => setEditing({ id: a.id, value: a.label ?? '' })}
                      className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-normal text-amber-600 hover:bg-amber-50 hover:text-amber-700"
                    >
                      <svg aria-hidden viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                      </svg>
                      Ganti nama
                    </button>
                  </p>
                )}
                <p className="text-xs text-slate-500">
                  {a.status === 'connected' && <>Terhubung{a.label && a.phone ? ` sebagai ${a.phone}` : ''}. AI membalas chat dan mengirim pesan pembuka.</>}
                  {a.status === 'qr' && 'Scan QR di bawah dari HP yang memakai nomor ini.'}
                  {a.status === 'connecting' && 'Menyiapkan koneksi ke WhatsApp...'}
                  {a.status === 'disconnected' && 'Belum terhubung.'}
                </p>
                {a.error && <p className="text-xs text-red-600">{a.error}</p>}
              </div>
              <div className="flex shrink-0 gap-2">
                {a.status === 'connected' || a.status === 'qr' ? (
                  <button
                    onClick={() => command(a, 'logout')}
                    disabled={busy === a.id}
                    className="rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                  >
                    {a.status === 'qr' ? 'Batal' : 'Putuskan'}
                  </button>
                ) : (
                  <button
                    onClick={() => command(a, 'connect')}
                    disabled={busy === a.id || a.status === 'connecting'}
                    className="rounded-xl bg-amber-500 px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50"
                  >
                    {a.status === 'connecting' ? 'Menghubungkan...' : 'Hubungkan'}
                  </button>
                )}
                {accounts.length > 1 && (
                  <button
                    onClick={() => remove(a)}
                    disabled={busy === a.id}
                    className="rounded-xl px-2 py-1.5 text-sm text-slate-400 hover:text-red-600 disabled:opacity-50"
                    aria-label={`Hapus ${a.name}`}
                  >
                    Hapus
                  </button>
                )}
              </div>
            </div>

            {a.status === 'qr' && a.qr && (
              <div className="flex flex-wrap items-center gap-6">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={a.qr} alt={`QR code untuk menautkan ${a.name}`} width={220} height={220} className="rounded-xl border border-slate-200 bg-white p-2" />
                <ol className="list-decimal space-y-1.5 pl-5 text-sm text-slate-600">
                  <li>Buka WhatsApp di HP yang memakai nomor ini.</li>
                  <li>
                    Ketuk <b>Pengaturan</b> (iPhone) atau menu <b>⋮</b> (Android), lalu <b>Perangkat tertaut</b>.
                  </li>
                  <li>
                    Ketuk <b>Tautkan perangkat</b> dan arahkan kamera ke QR ini.
                  </li>
                  <li className="text-xs text-slate-500">QR diperbarui otomatis dan berlaku sekitar 3 menit.</li>
                </ol>
              </div>
            )}
          </li>
        ))}
      </ul>

      {connected === 0 && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">
          Pakai nomor khusus bisnis. Ini cara tidak resmi (seperti WhatsApp Web): mengirim banyak pesan ke orang yang belum
          menyimpan nomormu bisa membuat nomor diblokir WhatsApp. Batas harian dan jeda kirim (berlaku per nomor) diatur di
          Pengaturan.
        </p>
      )}
    </section>
  )
}
