'use client'

import { useEffect, useState, type FormEvent } from 'react'

type Country = { code: string; name: string }
type Result = {
  placeId: string
  name: string
  address: string | null
  category: string | null
  city: string | null
  phoneRaw: string | null
}
type SearchState = {
  status: 'queued' | 'running' | 'done' | 'failed'
  resultCount: number
  error: string | null
}

const MAX_OPTIONS = [20, 60, 100, 250, 500]
const RADIUS_OPTIONS = [5, 10, 25, 50]

const inputClass =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-200'

export default function SearchPage() {
  const [countries, setCountries] = useState<Country[]>([])
  const [cities, setCities] = useState<string[]>([])
  const [keyword, setKeyword] = useState('')
  const [country, setCountry] = useState('US')
  const [city, setCity] = useState('')
  const [radiusKm, setRadiusKm] = useState('')
  const [maxResults, setMaxResults] = useState(100)
  const [searchId, setSearchId] = useState<number | null>(null)
  const [search, setSearch] = useState<SearchState | null>(null)
  const [results, setResults] = useState<Result[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/countries')
      .then((r) => r.json())
      .then(setCountries)
  }, [])

  useEffect(() => {
    setCity('')
    setRadiusKm('')
    fetch(`/api/cities?country=${country}`)
      .then((r) => r.json())
      .then(setCities)
  }, [country])

  useEffect(() => {
    if (searchId === null) return
    let stopped = false
    const poll = async () => {
      const res = await fetch(`/api/searches/${searchId}`)
      if (stopped || !res.ok) return
      const data = (await res.json()) as { search: SearchState; results: Result[] }
      setSearch(data.search)
      setResults(data.results)
      if (data.search.status === 'queued' || data.search.status === 'running') {
        setTimeout(poll, 2000)
      }
    }
    poll()
    return () => {
      stopped = true
    }
  }, [searchId])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setMessage(null)
    const res = await fetch('/api/searches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyword,
        country,
        city: city || null,
        radiusKm: radiusKm ? Number(radiusKm) : null,
        maxResults,
      }),
    })
    const data = await res.json()
    if (!res.ok) {
      setMessage(data.error)
      return
    }
    setResults([])
    setSelected(new Set())
    setSearch({ status: 'queued', resultCount: 0, error: null })
    setSearchId(data.id)
  }

  async function save() {
    const res = await fetch('/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ searchId, placeIds: [...selected] }),
    })
    const data = await res.json()
    setMessage(res.ok ? `${data.saved} lead baru disimpan.` : data.error)
    if (res.ok) setSelected(new Set())
  }

  function toggle(placeId: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(placeId)) next.delete(placeId)
      else next.add(placeId)
      return next
    })
  }

  const allSelected = results.length > 0 && selected.size === results.length
  const running = search?.status === 'queued' || search?.status === 'running'

  return (
    <div className="space-y-6 rounded-2xl bg-[#fffdf7] p-6">
      <p className="text-sm text-slate-600">
        Masukkan kata kunci bisnis dan lokasi untuk menarik data bisnis terbaru.
      </p>

      <form onSubmit={submit} className="space-y-4 rounded-xl border border-slate-200 bg-white/60 p-5">
        <div className="grid gap-4 md:grid-cols-3">
          <label className="space-y-1 text-sm">
            <span>Kata kunci</span>
            <input className={inputClass} value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="charcoal" required />
          </label>
          <label className="space-y-1 text-sm">
            <span>Negara</span>
            <select className={inputClass} value={country} onChange={(e) => setCountry(e.target.value)}>
              {countries.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>Kota</span>
            <select className={inputClass} value={city} onChange={(e) => { setCity(e.target.value); if (!e.target.value) setRadiusKm('') }}>
              <option value="">Semua kota</option>
              {cities.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>Radius</span>
            <select className={inputClass} value={radiusKm} onChange={(e) => setRadiusKm(e.target.value)} disabled={!city}>
              <option value="">Otomatis</option>
              {RADIUS_OPTIONS.map((km) => (
                <option key={km} value={km}>
                  {km} km
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>Maksimal hasil</span>
            <select className={inputClass} value={maxResults} onChange={(e) => setMaxResults(Number(e.target.value))}>
              {MAX_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n} hasil
                </option>
              ))}
            </select>
          </label>
        </div>
        <button type="submit" disabled={running} className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-medium text-white shadow hover:bg-amber-600 disabled:opacity-50">
          {running ? 'Mencari...' : 'Cari lead'}
        </button>
        {message && <p className="text-sm text-slate-700">{message}</p>}
      </form>

      <section className="rounded-xl border border-slate-200 bg-white">
        {!search ? (
          <p className="p-10 text-center text-sm text-slate-500">Belum ada hasil. Jalankan pencarian di atas dulu.</p>
        ) : (
          <>
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 text-sm">
              <span>
                {search.status === 'failed'
                  ? `Pencarian gagal: ${search.error}`
                  : running
                    ? `Mencari... ${results.length} hasil sejauh ini.`
                    : `${results.length} hasil ditemukan. Pilih lead yang ingin disimpan.`}
              </span>
              <button onClick={save} disabled={selected.size === 0} className="rounded-lg bg-amber-500 px-3 py-1.5 text-white disabled:opacity-40">
                Simpan {selected.size} lead terpilih
              </button>
            </div>
            <table className="w-full text-left text-sm">
              <thead className="text-slate-500">
                <tr>
                  <th className="w-10 px-4 py-2">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={() => setSelected(allSelected ? new Set() : new Set(results.map((r) => r.placeId)))}
                    />
                  </th>
                  <th className="px-2 py-2">Bisnis</th>
                  <th className="px-2 py-2">Kategori</th>
                  <th className="px-2 py-2">Kota</th>
                  <th className="px-2 py-2">Telepon</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.placeId} className="border-t border-slate-100">
                    <td className="px-4 py-3">
                      <input type="checkbox" checked={selected.has(r.placeId)} onChange={() => toggle(r.placeId)} />
                    </td>
                    <td className="px-2 py-3">
                      <div className="font-medium">{r.name}</div>
                      <div className="text-xs text-slate-500">{r.address}</div>
                    </td>
                    <td className="px-2 py-3">{r.category ?? '-'}</td>
                    <td className="px-2 py-3">{r.city ?? '-'}</td>
                    <td className="px-2 py-3">{r.phoneRaw ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  )
}