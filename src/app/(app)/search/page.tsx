'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Select } from '@/components/select'
import { distanceM } from '@/lib/places/geo'
import {
  DEFAULT_INVESTOR_TYPES,
  INVESTOR_SECTORS,
  INVESTOR_TYPES,
  type InvestorSectorId,
  type InvestorTypeId,
} from '@/lib/searches/investor'
import { KeywordAi } from './keyword-ai'
import { OutletPicker, type Outlet } from './outlet-picker'

type Country = { code: string; name: string }
type Result = {
  placeId: string
  name: string
  address: string | null
  category: string | null
  city: string | null
  lat: number | null
  lng: number | null
  phoneRaw: string | null
  website: string | null
  /** Investor searches: the AI's verdict on whether this is a real investor. */
  investorCheck?: 'investor' | 'not_investor' | 'unsure' | null
  investorReason?: string | null
}
type SearchState = {
  kind?: Mode
  status: 'queued' | 'running' | 'done' | 'failed'
  resultCount: number
  error: string | null
  /** The point it searched around; null for a city or country. */
  outlet?: { name: string; lat: number; lng: number } | null
}
type Mode = 'business' | 'investor'
type CityOption = { name: string; radiusKm: number }

const kmFormat = new Intl.NumberFormat('id-ID')

const MAX_OPTIONS = [20, 60, 100, 250, 500]
const RADIUS_OPTIONS = [5, 10, 25, 50]
const OUTLET_RADIUS_OPTIONS = [1, 2, 3, 4, 5]
const distanceFormat = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

const inputClass =
  'w-full rounded-xl border border-slate-200 bg-paper px-3.5 py-2.5 text-sm outline-none transition focus:border-amber-400 focus:ring-4 focus:ring-amber-100'

/** Search failures are stored as JSON {title, detail}; anything else gets a generic message (never raw API text). */
function searchErrorInfo(raw: string | null): { title: string; detail: string } {
  try {
    const parsed = JSON.parse(raw ?? '')
    if (parsed && typeof parsed.title === 'string') return { title: parsed.title, detail: String(parsed.detail ?? '') }
  } catch {
    // Older rows hold the raw API error.
  }
  return { title: 'Pencarian gagal', detail: 'Coba jalankan pencarian lagi beberapa saat lagi.' }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

const BADGES = {
  investor: ['bg-emerald-100 text-emerald-800', 'Investor'],
  not_investor: ['bg-red-100 text-red-700', 'Bukan investor'],
  unsure: ['bg-amber-100 text-amber-800', 'Belum pasti'],
} as const

/** The AI's verdict on one place from an investor search, with its reason. */
function InvestorBadge({ check, reason }: { check: keyof typeof BADGES | null; reason: string | null }) {
  if (!check) return <span className="text-xs text-slate-400 italic">sedang dicek...</span>
  const [tone, label] = BADGES[check]
  return (
    <div className="max-w-56 space-y-0.5">
      <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{label}</span>
      {reason && <div className="text-[11px] leading-snug text-slate-500">{reason}</div>}
    </div>
  )
}

type VerdictFilter = 'investor' | 'unsure' | 'not_investor' | 'checking' | 'all'

const VERDICT_FILTERS: { value: VerdictFilter; label: string }[] = [
  { value: 'investor', label: '✓ Investor terverifikasi' },
  { value: 'unsure', label: 'Belum pasti' },
  { value: 'checking', label: 'Sedang dicek AI' },
  { value: 'not_investor', label: 'Bukan investor' },
  { value: 'all', label: 'Semua' },
]

export default function SearchPage() {
  const [countries, setCountries] = useState<Country[]>([])
  const [cities, setCities] = useState<CityOption[]>([])
  const [coverageKm, setCoverageKm] = useState(0)
  const [mode, setMode] = useState<Mode>('business')
  const [keyword, setKeyword] = useState('')
  // What the owner offers, remembered between visits; the AI suggests keywords from it.
  const [goal, setGoal] = useState('')
  const [investorSector, setInvestorSector] = useState<InvestorSectorId>('fnb')
  const [investorTypes, setInvestorTypes] = useState<Set<InvestorTypeId>>(new Set(DEFAULT_INVESTOR_TYPES.fnb))
  const [customTypes, setCustomTypes] = useState<string[]>([])
  const [customDraft, setCustomDraft] = useState('')
  const [country, setCountry] = useState('ID')
  const [city, setCity] = useState('')
  // Kecamatan of the chosen city, for searching (and later promoting) one kecamatan at a time.
  const [kecamatanList, setKecamatanList] = useState<string[]>([])
  const [district, setDistrict] = useState('')
  const [radiusKm, setRadiusKm] = useState('')
  // Search around one of the business's own outlets instead of a city.
  const [nearOutlet, setNearOutlet] = useState(false)
  const [outlet, setOutlet] = useState<Outlet | null>(null)
  const [outletRadiusKm, setOutletRadiusKm] = useState(2)
  const [maxResults, setMaxResults] = useState(100)
  const [searchId, setSearchId] = useState<number | null>(null)
  const [search, setSearch] = useState<SearchState | null>(null)
  const [results, setResults] = useState<Result[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [message, setMessage] = useState<string | null>(null)
  // Investor searches: places the AI judged not to be investors are hidden unless asked for.
  const [verdictFilter, setVerdictFilter] = useState<VerdictFilter>('investor')

  useEffect(() => {
    fetch('/api/countries')
      .then((r) => r.json())
      .then(setCountries)
    fetch('/api/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { searchGoal?: string } | null) => s?.searchGoal && setGoal((typed) => typed || s.searchGoal!))
      .catch(() => {})
  }, [])

  useEffect(() => {
    setCity('')
    setRadiusKm('')
    fetch(`/api/cities?country=${country}`)
      .then((r) => r.json())
      .then((data: { cities: CityOption[]; coverageKm: number }) => {
        setCities(data.cities)
        setCoverageKm(data.coverageKm)
      })
  }, [country])

  useEffect(() => {
    setDistrict('')
    setKecamatanList([])
    if (!city) return
    let stale = false
    fetch(`/api/kecamatan?country=${country}&city=${encodeURIComponent(city)}`)
      .then((r) => r.json())
      .then((data: { kecamatan: string[] }) => !stale && setKecamatanList(data.kecamatan))
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [country, city])

  useEffect(() => {
    if (searchId === null) return
    let stopped = false
    const poll = async () => {
      const res = await fetch(`/api/searches/${searchId}`)
      if (stopped || !res.ok) return
      const data = (await res.json()) as { search: SearchState; results: Result[] }
      setSearch(data.search)
      setResults(data.results)
      const checking = data.search.kind === 'investor' && data.results.some((r) => !r.investorCheck)
      if (data.search.status === 'queued' || data.search.status === 'running' || checking) {
        setTimeout(poll, 2000)
      }
    }
    poll()
    return () => {
      stopped = true
    }
  }, [searchId])

  function toggleInvestorType(id: InvestorTypeId) {
    setInvestorTypes((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function addCustomType() {
    const term = customDraft.trim().replace(/\s+/g, ' ')
    if (term && term.length <= 60 && !customTypes.some((t) => t.toLowerCase() === term.toLowerCase()) && customTypes.length < 10) {
      setCustomTypes((prev) => [...prev, term])
    }
    setCustomDraft('')
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setMessage(null)
    const target = mode === 'business' ? { keyword } : { investorTypes: [...investorTypes], customTypes }
    const res = await fetch('/api/searches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: mode,
        ...target,
        country,
        ...(nearOutlet
          ? { outletId: outlet?.id, radiusKm: outletRadiusKm }
          : { city: city || null, district: city && district ? district : null, radiusKm: radiusKm ? Number(radiusKm) : null }),
        maxResults,
      }),
    })
    const data = await res.json()
    if (!res.ok) {
      setMessage(data.error)
      return
    }
    setResults([])
    setVerdictFilter('investor')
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
    setMessage(
      res.ok
        ? `${data.saved} lead baru disimpan. Email & LinkedIn dari website diambil otomatis di Lead Tersimpan.`
        : data.error,
    )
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

  const investorSearch = search?.kind === 'investor'
  const verdictOf = (r: Result): VerdictFilter => (r.investorCheck ?? 'checking') as VerdictFilter
  const verdictCounts = Object.fromEntries(
    VERDICT_FILTERS.map(({ value }) => [value, value === 'all' ? results.length : results.filter((r) => verdictOf(r) === value).length]),
  ) as Record<VerdictFilter, number>
  const center = search?.outlet
  const distanceOf = (r: Result) => (center && r.lat !== null && r.lng !== null ? distanceM(center, { lat: r.lat, lng: r.lng }) : Infinity)
  // Investor searches open on the places the AI confirmed; the rest are one click away.
  const matching = investorSearch && verdictFilter !== 'all' ? results.filter((r) => verdictOf(r) === verdictFilter) : results
  // Around an outlet: nearest first.
  const shown = center ? [...matching].sort((a, b) => distanceOf(a) - distanceOf(b)) : matching
  // "Select all" never picks places the AI judged not to be investors.
  const selectable = shown.filter((r) => r.investorCheck !== 'not_investor')
  const allSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.placeId))
  const running = search?.status === 'queued' || search?.status === 'running'

  return (
    <div className="space-y-6">
      <form onSubmit={submit} className="space-y-5 rounded-2xl bg-paper p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Cari Lead</h1>
            <p className="text-sm text-slate-500">
              {mode === 'business'
                ? 'Masukkan kata kunci bisnis dan lokasi untuk menarik data bisnis terbaru.'
                : investorSector === 'fnb'
                  ? 'Cari investor yang berkaitan dengan F&B: VC, private equity, waralaba, dan holding restoran dari Google Maps.'
                  : 'Cari kantor investor (VC, private equity, angel, family office) dari Google Maps.'}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-sm" role="group" aria-label="Jenis pencarian">
            {(['business', 'investor'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                aria-pressed={mode === value}
                className={`rounded-lg px-4 py-2 font-medium transition-colors ${
                  mode === value ? 'bg-amber-500 text-white shadow-sm' : 'text-slate-600 hover:text-slate-800'
                }`}
              >
                {value === 'business' ? 'Bisnis' : 'Investor'}
              </button>
            ))}
          </div>
        </div>

        {mode === 'business' ? (
          <div className="space-y-3">
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">Kata kunci</span>
              <input
                className={inputClass}
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                maxLength={300}
                placeholder={nearOutlet ? 'Contoh: kantor, sekolah, gym' : 'Contoh: kafe, dokter gigi, bengkel'}
                required
              />
              <span className="block text-xs text-slate-500">Pisahkan dengan koma untuk mencari beberapa jenis tempat sekaligus.</span>
            </label>
            <KeywordAi
              // Another place: the suggestions no longer fit.
              key={nearOutlet ? `outlet-${outlet?.id}` : `kota-${country}-${city}-${district}`}
              goal={goal}
              onGoal={setGoal}
              keyword={keyword}
              onKeyword={setKeyword}
              area={
                nearOutlet
                  ? { country, outletId: outlet?.id, radiusKm: outletRadiusKm }
                  : { country, city: city || null, district: city && district ? district : null, radiusKm: radiusKm ? Number(radiusKm) : null }
              }
              blocked={nearOutlet && !outlet ? 'Pilih outlet dulu di bawah, supaya AI menyesuaikan dengan lokasinya.' : null}
            />
          </div>
        ) : (
          <fieldset className="space-y-2 text-sm">
            <legend className="sr-only">Investor</legend>
            <div className="max-w-xs space-y-1.5">
              <span className="font-medium">Sektor</span>
              <Select
                ariaLabel="Sektor investor"
                value={investorSector}
                onChange={(value) => {
                  const sector = value as InvestorSectorId
                  setInvestorSector(sector)
                  setInvestorTypes(new Set(DEFAULT_INVESTOR_TYPES[sector]))
                }}
                options={INVESTOR_SECTORS.map((sec) => ({ value: sec.id, label: sec.label }))}
              />
            </div>
            <span className="block pt-2 font-medium">Jenis investor</span>
            <div className="flex flex-wrap gap-2">
              {INVESTOR_TYPES.filter((t) => t.sector === investorSector).map((t) => {
                const on = investorTypes.has(t.id)
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleInvestorType(t.id)}
                    aria-pressed={on}
                    className={`rounded-full border px-3.5 py-1.5 transition-colors ${
                      on ? 'border-amber-500 bg-amber-50 font-semibold text-amber-800' : 'border-slate-200 text-slate-600 hover:border-amber-300'
                    }`}
                  >
                    {on ? '✓ ' : ''}
                    {t.label}
                  </button>
                )
              })}
              {customTypes.map((t) => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-500 bg-amber-50 py-1.5 pr-2 pl-3.5 font-semibold text-amber-800"
                >
                  ✓ {t}
                  <button
                    type="button"
                    onClick={() => setCustomTypes((prev) => prev.filter((x) => x !== t))}
                    aria-label={`Hapus ${t}`}
                    className="grid h-5 w-5 place-items-center rounded-full hover:bg-amber-100"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <div className="flex max-w-xl gap-2">
              <input
                value={customDraft}
                onChange={(e) => setCustomDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addCustomType()
                  }
                }}
                maxLength={60}
                placeholder="Jenis lain, mis. investor properti, modal ventura syariah"
                aria-label="Jenis investor lain"
                className={inputClass}
              />
              <button
                type="button"
                onClick={addCustomType}
                disabled={!customDraft.trim()}
                className="shrink-0 rounded-xl border border-amber-500 px-4 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-50"
              >
                Tambah
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Tiap jenis dicari di setiap kota, jadi lebih banyak jenis = lebih banyak request ke Google. Bank, ATM, asuransi, serta restoran dan kafe
              otomatis disaring.
            </p>
          </fieldset>
        )}

        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-medium">Lokasi</span>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="Lokasi pencarian">
            {[false, true].map((near) => (
              <button
                key={String(near)}
                type="button"
                onClick={() => setNearOutlet(near)}
                aria-pressed={nearOutlet === near}
                className={`rounded-lg px-4 py-1.5 font-medium transition-colors ${
                  nearOutlet === near ? 'bg-amber-500 text-white shadow-sm' : 'text-slate-600 hover:text-slate-800'
                }`}
              >
                {near ? 'Sekitar outlet' : 'Per kota'}
              </button>
            ))}
          </div>
        </div>

        {nearOutlet && (
          <div className="grid gap-4 md:grid-cols-4">
            <OutletPicker value={outlet?.id ?? null} onChange={setOutlet} country={country} />
            <div className="space-y-1.5 text-sm">
              <span className="font-medium">Radius</span>
              <Select
                ariaLabel="Radius dari outlet"
                value={String(outletRadiusKm)}
                onChange={(value) => setOutletRadiusKm(Number(value))}
                options={OUTLET_RADIUS_OPTIONS.map((km) => ({ value: String(km), label: `${km} km` }))}
              />
              <p className="text-xs text-slate-500">Jarak lurus dari outlet. Tempat di luar radius tidak ikut.</p>
            </div>
            <div className="space-y-1.5 text-sm">
              <span className="font-medium">Maksimal hasil</span>
              <Select
                ariaLabel="Maksimal hasil"
                value={String(maxResults)}
                onChange={(value) => setMaxResults(Number(value))}
                options={MAX_OPTIONS.map((n) => ({ value: String(n), label: `${n} hasil` }))}
              />
            </div>
          </div>
        )}

        {!nearOutlet && (
        <div className={`grid gap-4 ${kecamatanList.length ? 'md:grid-cols-3 xl:grid-cols-5' : 'md:grid-cols-4'}`}>
          <div className="space-y-1.5 text-sm">
            <span className="font-medium">Negara</span>
            <Select
              ariaLabel="Negara"
              value={country}
              onChange={setCountry}
              options={countries.map((c) => ({ value: c.code, label: c.name }))}
            />
          </div>
          <div className="space-y-1.5 text-sm">
            <span className="font-medium">Kota</span>
            <Select
              ariaLabel="Kota"
              value={city}
              onChange={(value) => {
                setCity(value)
                setRadiusKm('')
              }}
              searchable
              options={[{ value: '', label: 'Semua kota' }, ...cities.map((c) => ({ value: c.name, label: c.name }))]}
            />
          </div>
          {kecamatanList.length > 0 && (
            <div className="space-y-1.5 text-sm">
              <span className="font-medium">Kecamatan</span>
              <Select
                ariaLabel="Kecamatan"
                value={district}
                onChange={setDistrict}
                searchable
                options={[{ value: '', label: `Semua kecamatan (${kecamatanList.length})` }, ...kecamatanList.map((k) => ({ value: k, label: k }))]}
              />
              <p className="text-xs text-slate-500">Cari di satu kecamatan saja, misalnya untuk promosi per kecamatan.</p>
            </div>
          )}
          <div className="space-y-1.5 text-sm">
            <span className="font-medium">Radius</span>
            <Select
              ariaLabel="Radius"
              value={radiusKm}
              onChange={setRadiusKm}
              disabled={!city}
              options={[
                {
                  value: '',
                  label: city
                    ? `Otomatis · ${cities.find((c) => c.name === city)?.radiusKm ?? '-'} km`
                    : coverageKm > 0
                      ? `Otomatis · ±${kmFormat.format(coverageKm)} km`
                      : 'Otomatis',
                },
                ...(city ? RADIUS_OPTIONS.map((km) => ({ value: String(km), label: `${km} km` })) : []),
              ]}
            />
            <p className="text-xs text-slate-500">
              {city
                ? 'Jarak dari pusat kota yang dipilih.'
                : `Mencakup seluruh ${countries.find((c) => c.code === country)?.name ?? 'negara'}; kota terbesar dicari lebih dulu.`}
            </p>
          </div>
          <div className="space-y-1.5 text-sm">
            <span className="font-medium">Maksimal hasil</span>
            <Select
              ariaLabel="Maksimal hasil"
              value={String(maxResults)}
              onChange={(value) => setMaxResults(Number(value))}
              options={MAX_OPTIONS.map((n) => ({ value: String(n), label: `${n} hasil` }))}
            />
          </div>
        </div>
        )}

        <div className="flex flex-wrap items-center gap-4">
          <button
            type="submit"
            disabled={running || (nearOutlet && !outlet) || (mode === 'investor' && investorTypes.size === 0 && customTypes.length === 0)}
            className="rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50"
          >
            {running ? 'Mencari...' : mode === 'business' ? 'Cari lead' : 'Cari investor'}
          </button>
          {message && <p className="text-sm text-slate-700">{message}</p>}
        </div>
      </form>

      {search?.status === 'failed' && (
        <div role="alert" className="flex gap-3 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800">
          <svg viewBox="0 0 20 20" width={20} height={20} aria-hidden="true" className="mt-0.5 shrink-0">
            <path d="M10 3 18 17H2L10 3Z" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinejoin="round" />
            <path d="M10 8v4M10 14.5v.01" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" />
          </svg>
          <div>
            <p className="font-semibold">{searchErrorInfo(search.error).title}</p>
            <p className="mt-1 opacity-90">{searchErrorInfo(search.error).detail}</p>
          </div>
        </div>
      )}

      {search?.status === 'failed' && results.length === 0 ? null : (
      <section className="overflow-hidden rounded-2xl bg-paper shadow-sm">
        {!search ? (
          <p className="p-10 text-center text-sm text-slate-500">Belum ada hasil. Jalankan pencarian di atas dulu.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3 text-sm">
              <span>
                {search.status === 'failed'
                  ? `${results.length} hasil sempat ditemukan sebelum pencarian berhenti.`
                  : running
                    ? `Mencari... ${results.length} hasil sejauh ini.`
                    : center && results.length === 0
                      ? `Tidak ada hasil di sekitar ${center.name}. Perbesar radius atau ganti kata kunci.`
                      : `${results.length} hasil ditemukan${center ? ` di sekitar ${center.name}, urut dari yang terdekat` : ''}. Pilih lead yang ingin disimpan.`}
                {investorSearch && results.length > 0 && (
                  <span className="mt-2 flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label="Hasil cek AI">
                    {VERDICT_FILTERS.filter(({ value }) => value === 'investor' || value === 'all' || verdictCounts[value] > 0).map(({ value, label }) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setVerdictFilter(value)}
                        aria-pressed={verdictFilter === value}
                        className={`rounded-full px-3 py-1 font-semibold ${
                          verdictFilter === value ? 'bg-amber-500 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {label} ({verdictCounts[value]})
                      </button>
                    ))}
                  </span>
                )}
              </span>
              <button onClick={save} disabled={selected.size === 0} className="rounded-xl bg-amber-500 px-4 py-2 font-medium text-white disabled:opacity-40">
                Simpan {selected.size} lead terpilih
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="w-10 px-5 py-2.5">
                      <input
                        type="checkbox"
                        aria-label="Pilih semua"
                        checked={allSelected}
                        onChange={() => setSelected(allSelected ? new Set() : new Set(selectable.map((r) => r.placeId)))}
                      />
                    </th>
                    <th className="px-2 py-2.5 font-medium">Bisnis</th>
                    <th className="px-2 py-2.5 font-medium">{investorSearch ? 'Kategori Google' : 'Kategori'}</th>
                    {investorSearch && <th className="px-2 py-2.5 font-medium">Cek AI</th>}
                    {center && <th className="px-2 py-2.5 font-medium">Jarak</th>}
                    <th className="px-2 py-2.5 font-medium">Kota</th>
                    <th className="px-2 py-2.5 font-medium">Telepon</th>
                    <th className="px-2 py-2.5 font-medium">Website</th>
                  </tr>
                </thead>
                <tbody>
                  {investorSearch && shown.length === 0 && results.length > 0 && (
                    <tr>
                      <td colSpan={8} className="px-5 py-8 text-center text-sm text-slate-500">
                        {verdictCounts.checking > 0
                          ? 'AI masih memeriksa hasil pencarian. Investor yang lolos muncul di sini.'
                          : 'Tidak ada hasil di kelompok ini. Coba lihat kelompok lain di atas, atau cari dengan jenis investor lain.'}
                      </td>
                    </tr>
                  )}
                  {shown.map((r) => (
                    <tr key={r.placeId} className={`border-t border-slate-100 ${r.investorCheck === 'not_investor' ? 'opacity-60' : ''}`}>
                      <td className="px-5 py-3">
                        <input type="checkbox" aria-label={`Pilih ${r.name}`} checked={selected.has(r.placeId)} onChange={() => toggle(r.placeId)} />
                      </td>
                      <td className="px-2 py-3">
                        <div className="font-medium">{r.name}</div>
                        <div className="text-xs text-slate-500">{r.address}</div>
                      </td>
                      <td className="px-2 py-3">{r.category ?? '-'}</td>
                      {investorSearch && (
                        <td className="px-2 py-3">
                          <InvestorBadge check={r.investorCheck ?? null} reason={r.investorReason ?? null} />
                        </td>
                      )}
                      {center && (
                        <td className="px-2 py-3 whitespace-nowrap">{Number.isFinite(distanceOf(r)) ? `${distanceFormat.format(distanceOf(r) / 1000)} km` : '-'}</td>
                      )}
                      <td className="px-2 py-3">{r.city ?? '-'}</td>
                      <td className="px-2 py-3 whitespace-nowrap">{r.phoneRaw ?? '-'}</td>
                      <td className="px-2 py-3">
                        {r.website ? (
                          <a href={r.website} target="_blank" rel="noreferrer" className="text-amber-600 hover:underline">
                            {hostOf(r.website)}
                          </a>
                        ) : (
                          '-'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      )}
    </div>
  )
}
