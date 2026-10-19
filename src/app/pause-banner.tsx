'use client'

import { useEffect, useState } from 'react'

export function PauseBanner() {
  const [paused, setPaused] = useState(false)
  const [reason, setReason] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const check = () => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((data) => {
        setPaused(Boolean(data.globalPause))
        setReason(data.pauseReason ?? null)
      })
      .catch(() => {})
  }

  useEffect(() => {
    check()
    const timer = setInterval(check, 10000)
    return () => clearInterval(timer)
  }, [])

  const resume = async () => {
    setLoading(true)
    await fetch('/api/settings/resume', { method: 'POST' }).catch(() => {})
    setLoading(false)
    check()
  }

  if (!paused) return null

  return (
    <div className="bg-red-500/90 text-white px-4 py-3 shadow-md">
      <div className="mx-auto max-w-6xl flex items-center justify-between text-sm">
        <div className="flex items-center gap-2">
          <span className="font-bold">⚠️ Pengiriman Dijeda Otomatis:</span>
          <span>{reason || 'Terjadi kesalahan kritis pada WhatsApp API'}</span>
        </div>
        <button
          onClick={resume}
          disabled={loading}
          className="rounded bg-white px-3 py-1 text-xs font-semibold text-red-600 shadow hover:bg-red-50 disabled:opacity-50"
        >
          {loading ? 'Melanjutkan...' : 'Lanjutkan Pengiriman'}
        </button>
      </div>
    </div>
  )
}