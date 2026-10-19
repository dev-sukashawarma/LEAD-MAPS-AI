'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import type { Lead } from '@/lib/db/schema'

const WA_LABELS: Record<string, string> = {
  new: 'Baru',
  queued: 'Antri chat AI',
  contacted: 'Sudah dihubungi',
  invalid: 'Bukan WA',
  skipped_landline: 'Telepon kantor',
  no_phone: 'Tanpa nomor',
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

const canStart = (l: Lead) => l.status === 'active' && l.waStatus === 'new' && Boolean(l.phoneE164)

export function LeadsTable({ leads }: { leads: Lead[] }) {
  const router = useRouter()
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const startable = leads.filter(canStart)
  const allSelected = startable.length > 0 && startable.every((l) => selected.has(l.id))

  function toggle(id: number) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function start() {
    setBusy(true)
    setMessage(null)
    const res = await fetch('/api/outreach/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadIds: [...selected] }),
    })
    const data = await res.json()
    setBusy(false)
    if (!res.ok) {
      setMessage({ ok: false, text: data.error ?? 'Gagal memulai chat' })
      return
    }
    setMessage({
      ok: true,
      text: `${data.queued} lead masuk antrian. AI mengirim pesan pembuka satu per satu saat WhatsApp terhubung, sesuai batas harian dan jam kerja.`,
    })
    setSelected(new Set())
    router.refresh()
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-4 py-3">
        <button
          onClick={start}
          disabled={busy || selected.size === 0}
          className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50"
        >
          {busy ? 'Memproses...' : `Mulai chat AI (${selected.size})`}
        </button>
        {startable.length > 0 && (
          <button
            onClick={() => setSelected(allSelected ? new Set() : new Set(startable.map((l) => l.id)))}
            className="text-sm font-semibold text-amber-700 hover:text-amber-800"
          >
            {allSelected ? 'Batalkan pilihan' : `Pilih semua yang bisa dihubungi (${startable.length})`}
          </button>
        )}
        {message && <span className={`text-sm ${message.ok ? 'text-emerald-700' : 'text-red-600'}`}>{message.text}</span>}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-500">
            <tr>
              <th className="w-10 px-3 py-2.5" />
              <th className="px-3 py-2.5 font-medium">Bisnis</th>
              <th className="px-3 py-2.5 font-medium">Jenis</th>
              <th className="px-3 py-2.5 font-medium">Kota</th>
              <th className="px-3 py-2.5 font-medium">Telepon</th>
              <th className="px-3 py-2.5 font-medium">Email</th>
              <th className="px-3 py-2.5 font-medium">LinkedIn</th>
              <th className="px-3 py-2.5 font-medium">Status WA</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {leads.map((l) => {
              const eligible = canStart(l)
              return (
                <tr key={l.id} className={eligible ? 'cursor-pointer hover:bg-slate-50' : ''} onClick={() => eligible && toggle(l.id)}>
                  <td className="px-3 py-3 text-center">
                    <input
                      type="checkbox"
                      aria-label={`Pilih ${l.name}`}
                      disabled={!eligible}
                      checked={selected.has(l.id)}
                      onChange={() => toggle(l.id)}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-medium">{l.name}</div>
                    <div className="text-xs text-slate-500">
                      {l.category ?? '-'}
                      {l.website && (
                        <>
                          {' · '}
                          <a
                            href={l.website}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="hover:text-amber-600 hover:underline"
                          >
                            {hostOf(l.website)}
                          </a>
                        </>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        l.kind === 'investor' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {l.kind === 'investor' ? 'Investor' : 'Bisnis'}
                    </span>
                  </td>
                  <td className="px-3 py-3">{l.city ?? '-'}</td>
                  <td className="px-3 py-3 whitespace-nowrap">{l.phoneE164 ?? '-'}</td>
                  <td className="px-3 py-3">
                    {l.email ? (
                      <a href={`mailto:${l.email}`} onClick={(e) => e.stopPropagation()} className="text-amber-600 hover:underline">
                        {l.email}
                      </a>
                    ) : l.enrichStatus === 'pending' ? (
                      <span className="text-xs text-slate-400 italic">sedang dicari...</span>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {l.linkedin ? (
                      <a href={l.linkedin} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="text-amber-600 hover:underline">
                        Profil
                      </a>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    {l.status === 'opted_out' ? 'Minta berhenti' : (WA_LABELS[l.waStatus] ?? l.waStatus)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
