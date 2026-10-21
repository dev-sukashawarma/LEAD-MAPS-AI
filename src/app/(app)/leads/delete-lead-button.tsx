'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

/** Removes one saved lead after a confirmation, then reloads the list. */
export function DeleteLeadButton({ id, name }: { id: number; name: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function remove() {
    if (!window.confirm(`Hapus ${name} dari lead tersimpan? Chat, email, dan antrian pesannya ikut terhapus.`)) return
    setBusy(true)
    try {
      const res = await fetch(`/api/leads/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        window.alert(data.error ?? 'Gagal menghapus lead, coba lagi.')
        return
      }
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      onClick={remove}
      disabled={busy}
      aria-label={`Hapus ${name}`}
      title="Hapus lead"
      className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6" />
      </svg>
    </button>
  )
}
