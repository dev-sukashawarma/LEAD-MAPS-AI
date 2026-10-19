'use client'

import { useCallback, useEffect, useState } from 'react'

type LinkState = {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected'
  phone: string | null
  error: string | null
  pendingCommand: 'connect' | 'logout' | null
  qr: string | null
}

export function WaLinkCard() {
  const [state, setState] = useState<LinkState | null>(null)
  const [busy, setBusy] = useState(false)
  const [waitingSince, setWaitingSince] = useState<number | null>(null)

  const load = useCallback(async () => {
    const res = await fetch('/api/wa-link')
    if (res.ok) setState(await res.json())
  }, [])

  const fast = state?.status === 'qr' || state?.status === 'connecting'
  useEffect(() => {
    load()
    const timer = setInterval(load, fast ? 2000 : 8000)
    return () => clearInterval(timer)
  }, [load, fast])

  useEffect(() => {
    if (state?.pendingCommand) setWaitingSince((t) => t ?? Date.now())
    else setWaitingSince(null)
  }, [state?.pendingCommand])

  async function send(action: 'connect' | 'logout') {
    if (action === 'logout' && !window.confirm('Putuskan akun WhatsApp ini dari LeadMap-AI? AI berhenti membalas sampai kamu scan ulang.')) return
    setBusy(true)
    const res = await fetch('/api/wa-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    })
    if (res.ok) setState(await res.json())
    setBusy(false)
  }

  if (!state) return <section className="h-24 animate-pulse rounded-2xl bg-paper shadow-sm" />

  const workerSlow = waitingSince !== null && Date.now() - waitingSince > 20_000

  return (
    <section className="rounded-2xl bg-paper p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 font-semibold">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                state.status === 'connected' ? 'bg-emerald-500' : state.status === 'disconnected' ? 'bg-slate-300' : 'bg-amber-400'
              }`}
            />
            Akun WhatsApp
          </h2>
          <p className="text-sm text-slate-500">
            {state.status === 'connected' && (
              <>
                Terhubung sebagai <b className="text-slate-800">{state.phone}</b>. AI membalas chat dari lead dan mengirim pesan
                pembuka dari antrian.
              </>
            )}
            {state.status === 'qr' && 'Scan QR di bawah dari HP yang memakai nomor WhatsApp bisnis kamu.'}
            {state.status === 'connecting' && 'Menyiapkan koneksi ke WhatsApp...'}
            {state.status === 'disconnected' && 'Belum ada akun WhatsApp yang terhubung.'}
          </p>
          {state.error && <p className="text-sm text-red-600">{state.error}</p>}
          {workerSlow && (
            <p className="text-sm text-red-600">Worker belum merespons. Pastikan service leadmap-worker berjalan.</p>
          )}
        </div>

        {state.status === 'connected' || state.status === 'qr' ? (
          <button
            onClick={() => send('logout')}
            disabled={busy}
            className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
          >
            {state.status === 'qr' ? 'Batal' : 'Putuskan'}
          </button>
        ) : (
          <button
            onClick={() => send('connect')}
            disabled={busy || state.status === 'connecting'}
            className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50"
          >
            {state.status === 'connecting' ? 'Menghubungkan...' : 'Hubungkan WhatsApp'}
          </button>
        )}
      </div>

      {state.status === 'qr' && state.qr && (
        <div className="mt-5 flex flex-wrap items-center gap-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={state.qr} alt="QR code untuk menautkan WhatsApp" width={220} height={220} className="rounded-xl border border-slate-200 bg-white p-2" />
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-slate-600">
            <li>Buka WhatsApp di HP.</li>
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

      {state.status === 'disconnected' && (
        <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">
          Pakai nomor khusus bisnis. Ini cara tidak resmi (seperti WhatsApp Web): mengirim banyak pesan ke orang yang belum
          menyimpan nomormu bisa membuat nomor diblokir WhatsApp. Batas harian dan jeda kirim diatur di Pengaturan.
        </p>
      )}
    </section>
  )
}
