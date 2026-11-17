'use client'

import { useEffect, useState } from 'react'
import { pollWhileVisible } from '@/lib/poll'
import { setAiStopped, useAiStopped } from './ai-master-switch'

export function PauseBanner() {
  const aiStopped = useAiStopped()
  const [restarting, setRestarting] = useState(false)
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
    const stopPolling = pollWhileVisible(check, 10000)
    return () => stopPolling()
  }, [])

  const resume = async () => {
    setLoading(true)
    await fetch('/api/settings/resume', { method: 'POST' }).catch(() => {})
    setLoading(false)
    check()
  }

  if (aiStopped) {
    return (
      <div className="mb-4 rounded-xl bg-red-600 px-4 py-3 text-white shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <div>
            <span className="font-bold">⛔ Semua AI dihentikan.</span> Tidak ada pesan pembuka, email, atau balasan otomatis yang
            dikirim. Antrian tetap tersimpan.
          </div>
          <button
            onClick={async () => {
              setRestarting(true)
              await setAiStopped(false)
              setRestarting(false)
            }}
            disabled={restarting}
            className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-red-600 shadow hover:bg-red-50 disabled:opacity-50"
          >
            {restarting ? 'Menjalankan...' : 'Jalankan AI lagi'}
          </button>
        </div>
      </div>
    )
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