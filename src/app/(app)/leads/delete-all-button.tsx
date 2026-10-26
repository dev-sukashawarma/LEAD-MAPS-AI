'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useConfirm } from '@/components/confirm-dialog'

const integer = new Intl.NumberFormat('id-ID')

/** Deletes every lead in the current tab and search, after a confirmation that says how many. */
export function DeleteAllLeadsButton({ kind, q, total, scope }: { kind: string; q: string; total: number; scope: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const { dialog, confirm } = useConfirm()

  async function removeAll() {
    const ok = await confirm({
      title: `Hapus ${integer.format(total)} lead?`,
      message: (
        <>
          Semua lead di <b>{scope}</b> dihapus, beserta chat, email, dan antrian pesannya. Tindakan ini tidak bisa dibatalkan.
        </>
      ),
      confirmLabel: `Hapus ${integer.format(total)} lead`,
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      const params = new URLSearchParams({ kind, ...(q ? { q } : {}) })
      const res = await fetch(`/api/leads?${params}`, { method: 'DELETE' })
      if (!res.ok) {
        await confirm({ title: 'Gagal menghapus lead', message: 'Coba lagi sebentar lagi.', notice: true })
        return
      }
      router.push(q || kind !== 'all' ? `/leads?${params}` : '/leads')
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {dialog}
      <button
        type="button"
        onClick={removeAll}
        disabled={busy}
        className="flex items-center gap-2 rounded-xl border border-red-200 px-4 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
      >
        <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6" />
        </svg>
        {busy ? 'Menghapus...' : q || kind !== 'all' ? `Hapus ${integer.format(total)} lead ini` : 'Hapus semua'}
      </button>
    </>
  )
}
