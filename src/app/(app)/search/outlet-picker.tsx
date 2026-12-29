'use client'

import { useEffect, useState } from 'react'
import { useConfirm } from '@/components/confirm-dialog'
import { Select } from '@/components/select'

export type Outlet = { id: number; name: string; address: string | null; country: string; lat: number; lng: number; placeId: string | null }
type Found = Omit<Outlet, 'id'>

const linkClass = 'text-xs font-semibold text-amber-700 hover:underline disabled:opacity-50'
const inputClass =
  'w-full rounded-xl border border-slate-200 bg-paper px-3.5 py-2.5 text-sm outline-none transition focus:border-amber-400 focus:ring-4 focus:ring-amber-100'

/** Picks one of the saved outlets to search around, and adds or removes them. */
export function OutletPicker({ value, onChange, country }: { value: number | null; onChange: (outlet: Outlet | null) => void; country: string }) {
  const [outlets, setOutlets] = useState<Outlet[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Found[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { dialog, confirm } = useConfirm()

  // Loaded only once someone searches around an outlet.
  useEffect(() => {
    fetch('/api/outlets')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((list: Outlet[]) => {
        setOutlets(list)
        if (list.length > 0) onChange(list.find((o) => o.id === value) ?? list[0])
        else setAdding(true)
      })
      .catch(() => setError('Daftar outlet tidak bisa dimuat. Buka ulang halaman ini.'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function call<T>(url: string, init?: RequestInit): Promise<T | null> {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(url, init)
      const data = await res.json().catch(() => null)
      if (res.ok) return data as T
      setError((data as { error?: string } | null)?.error ?? 'Gagal, coba lagi.')
    } catch {
      setError('Koneksi terputus, coba lagi.')
    } finally {
      setBusy(false)
    }
    return null
  }

  async function lookup() {
    if (query.trim().length < 3) return setError('Ketik nama atau alamat outlet, minimal 3 huruf')
    setFound(null)
    setFound(await call<Found[]>(`/api/outlets/lookup?${new URLSearchParams({ q: query.trim(), country })}`))
  }

  async function add(place: Found) {
    const saved = await call<Outlet>('/api/outlets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(place) })
    if (!saved) return
    setOutlets((prev) => [...(prev ?? []).filter((o) => o.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)))
    onChange(saved)
  }

  async function remove(outlet: Outlet) {
    const ok = await confirm({
      title: `Hapus ${outlet.name}?`,
      message: 'Outlet ini hilang dari pilihan. Lead dan hasil pencarian yang sudah ada tetap tersimpan.',
      confirmLabel: 'Hapus outlet',
      danger: true,
    })
    if (!ok || !(await call(`/api/outlets/${outlet.id}`, { method: 'DELETE' }))) return
    const left = (outlets ?? []).filter((o) => o.id !== outlet.id)
    setOutlets(left)
    onChange(left[0] ?? null)
    if (left.length === 0) setAdding(true)
  }

  const chosen = outlets?.find((o) => o.id === value)
  const isSaved = (place: Found) => outlets?.some((o) => (place.placeId ? o.placeId === place.placeId : o.lat === place.lat && o.lng === place.lng)) ?? false

  return (
    <div className="space-y-1.5 text-sm md:col-span-2">
      {dialog}
      <span className="font-medium">Outlet</span>
      <Select
        ariaLabel="Outlet"
        value={value === null ? '' : String(value)}
        onChange={(id) => onChange(outlets?.find((o) => o.id === Number(id)) ?? null)}
        disabled={!outlets?.length}
        placeholder={outlets ? 'Belum ada outlet' : 'Memuat...'}
        options={(outlets ?? []).map((o) => ({ value: String(o.id), label: o.name }))}
      />
      {chosen?.address && <p className="text-xs text-slate-500">{chosen.address}</p>}
      <div className="flex gap-4">
        <button type="button" onClick={() => setAdding((v) => !v)} aria-expanded={adding} className={linkClass}>
          {adding ? 'Tutup' : '+ Tambah outlet'}
        </button>
        {chosen && (
          <button type="button" onClick={() => remove(chosen)} disabled={busy} className="text-xs text-slate-500 hover:text-red-600 disabled:opacity-50">
            Hapus outlet ini
          </button>
        )}
      </div>

      {adding && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
          <div className="flex gap-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault() // not the lead search around it
                lookup()
              }}
              placeholder="Nama atau alamat outlet"
              aria-label="Nama atau alamat outlet"
              className={inputClass}
            />
            <button
              type="button"
              onClick={lookup}
              disabled={busy}
              className="shrink-0 rounded-xl border border-amber-500 px-4 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-50"
            >
              {busy ? 'Tunggu...' : 'Cari'}
            </button>
          </div>
          <p className="text-xs text-slate-500">Bisa juga tempel koordinat, mis. -6.2088, 106.8456.</p>
          {found?.length === 0 && <p className="text-xs text-slate-600">Tidak ketemu. Tambahkan nama jalan atau kotanya.</p>}
          {found && found.length > 0 && (
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 bg-paper">
              {found.map((place) => (
                <li key={place.placeId ?? `${place.lat},${place.lng}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <span className="min-w-0">
                    <span className="block font-medium">{place.name}</span>
                    {place.address && <span className="block text-xs text-slate-500">{place.address}</span>}
                  </span>
                  {isSaved(place) ? (
                    <span className="shrink-0 text-xs font-semibold text-emerald-700">Tersimpan</span>
                  ) : (
                    <button type="button" onClick={() => add(place)} disabled={busy} aria-label={`Simpan ${place.name}`} className={`shrink-0 ${linkClass}`}>
                      Simpan
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    </div>
  )
}
