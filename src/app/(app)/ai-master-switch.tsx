'use client'

import { useCallback, useEffect, useState } from 'react'
import { pollWhileVisible } from '@/lib/poll'
import { useConfirm } from '@/components/confirm-dialog'

/** Notifies the banner and the switch that the master state changed, without waiting for their next poll. */
export const AI_MASTER_EVENT = 'leadmap:ai-master'

export async function setAiStopped(stopped: boolean): Promise<boolean> {
  const res = await fetch('/api/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ aiStopped: stopped }),
  }).catch(() => null)
  if (res?.ok) window.dispatchEvent(new Event(AI_MASTER_EVENT))
  return Boolean(res?.ok)
}

/** Whether the master switch is off, kept fresh by polling and by changes made on this page. */
export function useAiStopped(): boolean | null {
  const [stopped, setStopped] = useState<boolean | null>(null)
  const load = useCallback(() => {
    fetch('/api/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { aiStopped?: boolean } | null) => s && setStopped(Boolean(s.aiStopped)))
      .catch(() => {})
  }, [])
  useEffect(() => {
    load()
    const stopPolling = pollWhileVisible(load, 10_000)
    window.addEventListener(AI_MASTER_EVENT, load)
    return () => {
      stopPolling()
      window.removeEventListener(AI_MASTER_EVENT, load)
    }
  }, [load])
  return stopped
}

/** Sidebar master switch: stops (or restarts) every message the AI sends, in one click. */
export function AiMasterSwitch() {
  const stopped = useAiStopped()
  const [busy, setBusy] = useState(false)
  const { dialog, confirm } = useConfirm()

  async function toggle() {
    const ok = stopped
      ? await confirm({
          title: 'Jalankan AI lagi?',
          message: 'AI kembali mengirim pesan dan email pembuka dari antrian dan membalas chat lead, sesuai Pengaturan.',
          confirmLabel: 'Jalankan AI',
        })
      : await confirm({
          title: 'Hentikan semua AI?',
          message:
            'AI berhenti total: tidak ada pesan pembuka WhatsApp, email pembuka, maupun balasan otomatis yang dikirim. Antrian tetap tersimpan, dan chat yang masuk ditandai Perlu dibalas manusia.',
          confirmLabel: 'Hentikan AI',
          danger: true,
        })
    if (!ok) return
    setBusy(true)
    await setAiStopped(!stopped)
    setBusy(false)
  }

  if (stopped === null) return <div className="h-14 animate-pulse rounded-xl bg-white/5" />

  return (
    <>
      {dialog}
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        aria-pressed={!stopped}
        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors disabled:opacity-60 ${
          stopped ? 'bg-red-600 text-white hover:bg-red-700' : 'border border-emerald-500/40 bg-emerald-500/10 text-white hover:bg-emerald-500/20'
        }`}
      >
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${stopped ? 'bg-white/20' : 'bg-emerald-500'}`}>
          {stopped ? (
            <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
              <path d="M8 5v14l11-7z" />
            </svg>
          ) : (
            <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
              <rect x="6" y="6" width="12" height="12" rx="1.5" />
            </svg>
          )}
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold">{stopped ? 'AI dihentikan' : 'AI aktif'}</span>
          <span className={`block text-xs ${stopped ? 'text-red-100' : 'text-emerald-300'}`}>
            {busy ? 'Menyimpan...' : stopped ? 'Klik untuk jalankan lagi' : 'Klik untuk hentikan semua'}
          </span>
        </span>
      </button>
    </>
  )
}
