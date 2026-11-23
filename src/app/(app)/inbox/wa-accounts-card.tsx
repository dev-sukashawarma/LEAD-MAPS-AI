'use client'

import { useCallback, useEffect, useState } from 'react'
import { pollWhileVisible } from '@/lib/poll'
import { useConfirm } from '@/components/confirm-dialog'
import { WARMUP_DAYS, WARMUP_INTRO, WARMUP_STEPS, WARMUP_TIP } from '@/lib/whatsapp/warmup'

export type WaAccountView = {
  id: number
  name: string
  label: string | null
  phone: string | null
  status: 'disconnected' | 'connecting' | 'qr' | 'connected'
  error: string | null
  pendingCommand: 'connect' | 'logout' | 'pairing_code' | null
  qr: string | null
  rawQr: string | null
  pairingCode: string | null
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
  const [pairingTabs, setPairingTabs] = useState<Record<number, 'qr' | 'code'>>({})
  const [pairingInputs, setPairingInputs] = useState<Record<number, string>>({})
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [showRawQr, setShowRawQr] = useState<Record<number, boolean>>({})
  const { dialog, confirm } = useConfirm()

  function copyToClipboard(text: string, key: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).then(() => {
        setCopiedKey(key)
        setTimeout(() => setCopiedKey(null), 2500)
      })
    }
  }

  async function requestPairing(accountId: number) {
    const phone = (pairingInputs[accountId] ?? '').trim()
    if (!phone) {
      setError('Masukkan nomor WhatsApp terlebih dahulu')
      return
    }
    await call(accountId, `/api/wa-accounts/${accountId}`, {
      method: 'POST',
      body: JSON.stringify({ action: 'pairing_code', phone }),
    })
  }

  const load = useCallback(async () => {
    const res = await fetch('/api/wa-accounts')
    if (res.ok) setAccounts(await res.json())
  }, [])

  const fast = Boolean(accounts?.some((a) => a.status === 'qr' || a.status === 'connecting'))
  useEffect(() => {
    load()
    const stopPolling = pollWhileVisible(load, fast ? 2000 : 8000)
    return () => stopPolling()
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
                  {a.status === 'qr' && (a.pairingCode ? 'Tautkan dengan kode 8 digit di HP Anda.' : 'Scan QR atau tautkan via nomor HP di bawah.')}
                  {a.status === 'connecting' && 'Menyiapkan koneksi ke WhatsApp...'}
                  {a.status === 'disconnected' && 'Belum terhubung.'}
                </p>
                {a.error && <p className="text-xs text-red-600">{a.error}</p>}
              </div>
              <div className="flex shrink-0 gap-2">
                {a.status === 'connected' || a.status === 'qr' || Boolean(a.pairingCode) ? (
                  <button
                    onClick={() => command(a, 'logout')}
                    disabled={busy === a.id}
                    className="rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                  >
                    {a.status === 'connected' ? 'Putuskan' : 'Batal'}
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

            {((a.status === 'qr' && a.qr) || Boolean(a.pairingCode) || (a.status === 'connecting' && a.pendingCommand === 'pairing_code')) && (() => {
              const tab = pairingTabs[a.id] ?? (a.pairingCode ? 'code' : 'qr')
              return (
                <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                  {/* Switcher Tab */}
                  <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
                    <button
                      type="button"
                      onClick={() => setPairingTabs((prev) => ({ ...prev, [a.id]: 'qr' }))}
                      className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        tab === 'qr'
                          ? 'bg-amber-500 text-white shadow-sm'
                          : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
                      }`}
                    >
                      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z" />
                      </svg>
                      Scan QR Code
                    </button>
                    <button
                      type="button"
                      onClick={() => setPairingTabs((prev) => ({ ...prev, [a.id]: 'code' }))}
                      className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        tab === 'code'
                          ? 'bg-amber-500 text-white shadow-sm'
                          : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
                      }`}
                    >
                      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
                      </svg>
                      Input Nomor HP (Kode Manual)
                    </button>
                  </div>

                  {/* Tab: QR Code */}
                  {tab === 'qr' && (
                    <div className="flex flex-wrap items-start gap-6">
                      <div className="flex flex-col items-center">
                        {a.qr ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={a.qr}
                            alt={`QR code untuk menautkan ${a.name}`}
                            width={220}
                            height={220}
                            className="rounded-xl border border-slate-200 bg-white p-2 shadow-sm"
                          />
                        ) : (
                          <div className="flex h-[220px] w-[220px] items-center justify-center rounded-xl border border-slate-200 bg-white p-2 text-xs text-slate-400">
                            Menyiapkan QR Code...
                          </div>
                        )}

                        {a.rawQr && (
                          <div className="mt-2.5 flex w-[220px] flex-col gap-1.5">
                            <button
                              type="button"
                              onClick={() => copyToClipboard(a.rawQr!, `rawqr-${a.id}`)}
                              className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors shadow-xs"
                            >
                              {copiedKey === `rawqr-${a.id}` ? (
                                <span className="font-semibold text-emerald-600">✓ Kode QR Tersalin!</span>
                              ) : (
                                <>
                                  <svg className="h-3.5 w-3.5 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
                                  </svg>
                                  <span>Salin Teks Kode QR</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowRawQr((prev) => ({ ...prev, [a.id]: !prev[a.id] }))}
                              className="text-[11px] text-slate-500 hover:text-slate-700 text-center underline underline-offset-2"
                            >
                              {showRawQr[a.id] ? 'Sembunyikan teks mentah' : 'Tampilkan teks mentah QR'}
                            </button>
                            {showRawQr[a.id] && (
                              <textarea
                                readOnly
                                value={a.rawQr}
                                rows={3}
                                className="w-full rounded border border-slate-200 bg-white p-1.5 text-[10px] font-mono text-slate-600 outline-none select-all resize-none"
                                onClick={(e) => (e.target as HTMLTextAreaElement).select()}
                              />
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-[260px] space-y-2">
                        <h4 className="text-sm font-semibold text-slate-800">Cara Scan QR:</h4>
                        <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-600">
                          <li>Buka WhatsApp di HP yang memakai nomor ini.</li>
                          <li>
                            Ketuk <b>Pengaturan</b> (iPhone) atau menu <b>⋮</b> (Android), lalu <b>Perangkat tertaut</b>.
                          </li>
                          <li>
                            Ketuk <b>Tautkan perangkat</b> dan arahkan kamera ke QR di samping.
                          </li>
                          <li className="text-xs text-slate-500">
                            QR diperbarui otomatis dan berlaku sekitar 3 menit. Jika kamera HP bermasalah, gunakan tab <b>Input Nomor HP (Kode Manual)</b> di atas.
                          </li>
                        </ol>
                      </div>
                    </div>
                  )}

                  {/* Tab: Pairing Code (Manual Input) */}
                  {tab === 'code' && (
                    <div className="space-y-4">
                      {!a.pairingCode ? (
                        <div className="max-w-md space-y-3 rounded-xl border border-amber-200 bg-white p-4 shadow-xs">
                          <div className="space-y-1.5">
                            <label className="text-xs font-semibold text-slate-700">
                              Nomor WhatsApp Aktif di HP
                            </label>
                            <div className="flex gap-2">
                              <input
                                type="tel"
                                placeholder="Contoh: 08123456789 atau 628123456789"
                                value={pairingInputs[a.id] ?? ''}
                                onChange={(e) => setPairingInputs((prev) => ({ ...prev, [a.id]: e.target.value }))}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault()
                                    requestPairing(a.id)
                                  }
                                }}
                                disabled={busy === a.id}
                                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
                              />
                              <button
                                type="button"
                                onClick={() => requestPairing(a.id)}
                                disabled={busy === a.id}
                                className="shrink-0 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50"
                              >
                                {busy === a.id ? 'Meminta...' : 'Dapatkan Kode'}
                              </button>
                            </div>
                            <p className="text-[11px] text-slate-500">
                              Pastikan HP sedang aktif dan aplikasi WhatsApp terbuka. Kode 8 digit akan muncul setelah tombol diklik.
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="max-w-md space-y-3 rounded-xl border border-amber-300 bg-amber-50/70 p-4">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold uppercase tracking-wider text-amber-900">
                              Kode Tautan WhatsApp (8 Digit)
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setPairingInputs((prev) => ({ ...prev, [a.id]: '' }))
                                requestPairing(a.id)
                              }}
                              className="text-xs text-amber-700 underline hover:text-amber-900"
                            >
                              Ganti nomor / minta baru
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-3 rounded-xl border-2 border-dashed border-amber-400 bg-white px-5 py-3 shadow-inner">
                            <span className="font-mono text-2xl font-bold tracking-widest text-slate-900 sm:text-3xl">
                              {a.pairingCode}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyToClipboard(a.pairingCode!.replace('-', ''), `code-${a.id}`)}
                              className="shrink-0 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-amber-600"
                            >
                              {copiedKey === `code-${a.id}` ? '✓ Tersalin!' : 'Salin Kode'}
                            </button>
                          </div>

                          <div className="space-y-1.5 pt-1">
                            <h5 className="text-xs font-semibold text-slate-800">Cara Memasukkan Kode di HP:</h5>
                            <ol className="list-decimal space-y-1 pl-4 text-xs text-slate-600">
                              <li>Buka WhatsApp di HP Anda.</li>
                              <li>
                                Buka menu titik tiga <b>⋮</b> (Android) atau <b>Pengaturan</b> (iPhone) &gt; <b>Perangkat tertaut</b>.
                              </li>
                              <li>
                                Ketuk <b>Tautkan perangkat</b>.
                              </li>
                              <li>
                                Ketuk <b>Tautkan dengan nomor telepon saja</b> di bagian paling bawah layar.
                              </li>
                              <li>
                                Ketik kode <b>{a.pairingCode}</b> yang tertera di atas.
                              </li>
                            </ol>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })()}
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

      {/* Open by default until a number is connected. */}
      <details open={connected === 0} className="group rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-slate-700">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-semibold text-amber-900">
          <span>🔥 Panduan: nomor WhatsApp baru wajib dipanaskan {WARMUP_DAYS} hari</span>
          <span className="text-amber-700 transition group-open:rotate-180">⌄</span>
        </summary>
        <p className="mt-3 text-xs leading-relaxed text-slate-600">{WARMUP_INTRO}</p>
        <ol className="mt-3 space-y-2.5">
          {WARMUP_STEPS.map((step, i) => (
            <li key={step.title} className="flex gap-3">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-amber-500 text-[10px] font-bold text-white">{i + 1}</span>
              <span className="text-xs leading-relaxed">
                <b className="text-slate-800">{step.title}.</b> {step.body}
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-xs text-amber-800">💡 {WARMUP_TIP}</p>
      </details>
    </section>
  )
}
