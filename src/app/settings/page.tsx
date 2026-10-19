'use client'

import { useEffect, useState, type FormEvent } from 'react'

type Settings = {
  productInfo: string
  dailyCap: number
  minDelaySec: number
  maxDelaySec: number
  startHour: number
  endHour: number
  globalPause: boolean
  pauseReason: string | null
}

const inputClass =
  'w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-200'

export default function SettingsPage() {
  const [productInfo, setProductInfo] = useState('')
  const [dailyCap, setDailyCap] = useState(50)
  const [minDelaySec, setMinDelaySec] = useState(30)
  const [maxDelaySec, setMaxDelaySec] = useState(90)
  const [startHour, setStartHour] = useState(9)
  const [endHour, setEndHour] = useState(17)
  const [globalPause, setGlobalPause] = useState(false)
  const [pauseReason, setPauseReason] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)

  const loadSettings = () => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((data: Settings) => {
        setProductInfo(data.productInfo ?? '')
        setDailyCap(data.dailyCap ?? 50)
        setMinDelaySec(data.minDelaySec ?? 30)
        setMaxDelaySec(data.maxDelaySec ?? 90)
        setStartHour(data.startHour ?? 9)
        setEndHour(data.endHour ?? 17)
        setGlobalPause(Boolean(data.globalPause))
        setPauseReason(data.pauseReason ?? null)
      })
      .catch(() => {})
  }

  useEffect(() => {
    loadSettings()
  }, [])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setSavedMessage(null)
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        productInfo,
        dailyCap: Number(dailyCap),
        minDelaySec: Number(minDelaySec),
        maxDelaySec: Number(maxDelaySec),
        startHour: Number(startHour),
        endHour: Number(endHour),
      }),
    })
    setLoading(false)
    if (res.ok) {
      setSavedMessage('Pengaturan berhasil disimpan!')
      setTimeout(() => setSavedMessage(null), 3000)
    } else {
      setSavedMessage('Gagal menyimpan pengaturan.')
    }
  }

  const resume = async () => {
    await fetch('/api/settings/resume', { method: 'POST' }).catch(() => {})
    loadSettings()
  }

  return (
    <div className="max-w-3xl space-y-6 rounded-2xl bg-[#fffdf7] p-6 border border-slate-200 shadow-sm">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-800">Pengaturan Outreach & AI</h1>
        <p className="text-xs text-slate-500 mt-1">
          Atur informasi produk untuk AI responder, batas harian pengiriman WhatsApp, dan jam kerja penerima pesan.
        </p>
      </div>

      {globalPause && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-red-800 text-sm">Status: Pengiriman Sedang Dijeda</h3>
            <p className="text-xs text-red-600 mt-0.5">{pauseReason || 'Terjadi error rate limit atau token'}</p>
          </div>
          <button
            onClick={resume}
            className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-red-700"
          >
            Lanjutkan Pengiriman
          </button>
        </div>
      )}

      <form onSubmit={save} className="space-y-6">
        {/* Product Info */}
        <div className="space-y-2">
          <label className="block text-sm font-semibold text-slate-800">
            Informasi Produk & Penawaran (Knowledge Base AI)
          </label>
          <p className="text-xs text-slate-500">
            Penjelasan produk, spesifikasi, harga acuan, keunggulan, atau FAQ. AI responder akan mengacu pada informasi ini saat menjawab prospek.
          </p>
          <textarea
            className={`${inputClass} min-h-[140px] font-sans`}
            value={productInfo}
            onChange={(e) => setProductInfo(e.target.value)}
            placeholder="Contoh: Kami adalah supplier briket arang kelapa premium langsung dari Indonesia. Spesifikasi: kadar abu < 2.5%, kalori 7500 kcal, bentuk kubus 25mm. MOQ 1 container 20ft (18 MT). Pelabuhan muat Tanjung Priok Jakarta..."
          />
        </div>

        {/* Sending Rules */}
        <div className="grid gap-5 md:grid-cols-2 pt-2 border-t border-slate-100">
          <label className="space-y-1 text-sm">
            <span className="font-semibold text-slate-800">Batas Harian (Pesan Baru / Hari)</span>
            <input
              type="number"
              min={1}
              max={1000}
              className={inputClass}
              value={dailyCap}
              onChange={(e) => setDailyCap(Number(e.target.value))}
              required
            />
            <span className="text-[11px] text-slate-400 block">Rekomendasi: 50 untuk menjaga quality rating nomor Meta.</span>
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-sm">
              <span className="font-semibold text-slate-800">Jeda Min (Detik)</span>
              <input
                type="number"
                min={5}
                max={3600}
                className={inputClass}
                value={minDelaySec}
                onChange={(e) => setMinDelaySec(Number(e.target.value))}
                required
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-semibold text-slate-800">Jeda Max (Detik)</span>
              <input
                type="number"
                min={5}
                max={3600}
                className={inputClass}
                value={maxDelaySec}
                onChange={(e) => setMaxDelaySec(Number(e.target.value))}
                required
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-sm">
              <span className="font-semibold text-slate-800">Jam Mulai Kirim</span>
              <input
                type="number"
                min={0}
                max={23}
                className={inputClass}
                value={startHour}
                onChange={(e) => setStartHour(Number(e.target.value))}
                required
              />
              <span className="text-[11px] text-slate-400 block">Zona waktu lead (mis. 09)</span>
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-semibold text-slate-800">Jam Selesai Kirim</span>
              <input
                type="number"
                min={1}
                max={24}
                className={inputClass}
                value={endHour}
                onChange={(e) => setEndHour(Number(e.target.value))}
                required
              />
              <span className="text-[11px] text-slate-400 block">Eksklusif (mis. 17)</span>
            </label>
          </div>
        </div>

        <div className="flex items-center gap-4 pt-4 border-t border-slate-100">
          <button
            type="submit"
            disabled={loading}
            className="rounded-lg bg-amber-500 px-6 py-2.5 text-sm font-semibold text-white shadow hover:bg-amber-600 disabled:opacity-50"
          >
            {loading ? 'Menyimpan...' : 'Simpan Pengaturan'}
          </button>
          {savedMessage && (
            <span className="text-sm font-semibold text-emerald-600">{savedMessage}</span>
          )}
        </div>
      </form>
    </div>
  )
}