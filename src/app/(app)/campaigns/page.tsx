'use client'

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'

type Campaign = {
  id: number
  name: string
  templateName: string
  templateLang: string
  status: 'running' | 'paused' | 'done'
  pending: number
  sent: number
  failed: number
}

type EligibleLead = {
  id: number
  name: string
  city: string | null
  category: string | null
  phoneE164: string | null
}

type Field = 'name' | 'city' | 'category'
type Fill = { field: Field } | { text: string }

const FIELD_LABELS: Record<Field, string> = { name: 'Nama bisnis', city: 'Kota', category: 'Kategori' }

const LANGUAGES = [
  { value: 'en_US', label: 'English (US)' },
  { value: 'en', label: 'English' },
  { value: 'en_GB', label: 'English (UK)' },
  { value: 'id', label: 'Bahasa Indonesia' },
  { value: 'ar', label: 'Arabic' },
]

const STATUS_STYLE: Record<Campaign['status'], { label: string; className: string }> = {
  running: { label: 'Berjalan', className: 'bg-emerald-100 text-emerald-800' },
  paused: { label: 'Dijeda', className: 'bg-amber-100 text-amber-800' },
  done: { label: 'Selesai', className: 'bg-slate-100 text-slate-700' },
}

const inputClass =
  'w-full rounded-xl border border-slate-200 bg-paper px-3.5 py-2.5 text-sm outline-none transition focus:border-amber-400 focus:ring-4 focus:ring-amber-100'

function fillValue(fill: Fill, lead: EligibleLead | undefined): string {
  if ('text' in fill) return fill.text.trim() || '-'
  return lead?.[fill.field]?.trim() || '-'
}

function Step({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 p-5">
      <div className="flex items-start gap-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-amber-500 text-xs font-bold text-white">{n}</span>
        <div>
          <h3 className="font-semibold">{title}</h3>
          {hint && <p className="text-xs text-slate-500">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  )
}

export default function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [eligibleLeads, setEligibleLeads] = useState<EligibleLead[]>([])
  const [name, setName] = useState('')
  const [templateName, setTemplateName] = useState('')
  const [templateLang, setTemplateLang] = useState('en_US')
  const [fills, setFills] = useState<Fill[]>([{ field: 'name' }])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(() => {
    fetch('/api/campaigns')
      .then((r) => r.json())
      .then((data) => {
        setCampaigns(data.campaigns ?? [])
        setEligibleLeads(data.eligibleLeads ?? [])
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    load()
    const timer = setInterval(load, 5000)
    return () => clearInterval(timer)
  }, [load])

  const visibleLeads = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return eligibleLeads
    return eligibleLeads.filter((l) => [l.name, l.city, l.category].some((v) => v?.toLowerCase().includes(q)))
  }, [eligibleLeads, filter])

  const previewLead = eligibleLeads.find((l) => selected.has(l.id)) ?? eligibleLeads[0]
  const allVisibleSelected = visibleLeads.length > 0 && visibleLeads.every((l) => selected.has(l.id))

  function toggleLead(id: number) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleVisible() {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const l of visibleLeads) {
        if (allVisibleSelected) next.delete(l.id)
        else next.add(l.id)
      }
      return next
    })
  }

  function changeFill(index: number, value: string) {
    setFills((fs) => fs.map((f, i) => (i !== index ? f : value === 'text' ? { text: '' } : { field: value as Field })))
  }

  async function setStatus(id: number, status: 'running' | 'paused') {
    await fetch(`/api/campaigns/${id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    })
    load()
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setMessage(null)
    setLoading(true)
    const res = await fetch('/api/campaigns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, templateName: templateName.trim(), templateLang, variables: fills, leadIds: [...selected] }),
    })
    const data = await res.json()
    setLoading(false)
    if (!res.ok) {
      setMessage({ ok: false, text: data.error ?? 'Gagal membuat kampanye' })
      return
    }
    setMessage({
      ok: true,
      text: `Kampanye dibuat: ${data.queued} lead masuk antrian${data.skipped ? `, ${data.skipped} dilewati` : ''}.`,
    })
    setName('')
    setSelected(new Set())
    load()
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl bg-paper p-6 shadow-sm">
        <div className="mb-4">
          <h1 className="text-2xl font-bold">Kampanye</h1>
          <p className="text-sm text-slate-500">
            Kirim pesan WhatsApp pertama ke lead tersimpan secara otomatis: pelan-pelan, di jam kerja lokal mereka.
          </p>
        </div>

        {campaigns.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
            Belum ada kampanye. Buat kampanye pertama di bawah.
          </p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {campaigns.map((c) => {
              const total = c.sent + c.pending + c.failed
              const status = STATUS_STYLE[c.status]
              return (
                <li key={c.id} className="space-y-3 rounded-xl border border-slate-200 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{c.name}</div>
                      <div className="truncate text-xs text-slate-500">
                        Template {c.templateName} · {c.templateLang}
                      </div>
                    </div>
                    <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${status.className}`}>{status.label}</span>
                  </div>
                  <div className="flex h-2 overflow-hidden rounded-full bg-slate-100" title={`${c.sent} terkirim, ${c.failed} gagal, ${c.pending} antri`}>
                    <div className="bg-emerald-500" style={{ width: `${total ? (c.sent / total) * 100 : 0}%` }} />
                    <div className="bg-red-400" style={{ width: `${total ? (c.failed / total) * 100 : 0}%` }} />
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500">
                      <b className="text-slate-800">{c.sent}</b> terkirim · <b className="text-slate-800">{c.pending}</b> antri ·{' '}
                      <b className="text-slate-800">{c.failed}</b> gagal
                    </span>
                    {c.status !== 'done' && (
                      <button
                        onClick={() => setStatus(c.id, c.status === 'running' ? 'paused' : 'running')}
                        className="rounded-lg border border-slate-200 px-3 py-1 font-medium hover:bg-slate-50"
                      >
                        {c.status === 'running' ? 'Jeda' : 'Lanjutkan'}
                      </button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <form onSubmit={submit} className="space-y-5 rounded-2xl bg-paper p-6 shadow-sm">
        <h2 className="text-lg font-bold">Buat kampanye baru</h2>

        <Step n={1} title="Nama kampanye" hint="Hanya untuk kamu, tidak terlihat oleh lead.">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="mis. Pembeli charcoal UAE" required />
        </Step>

        <Step
          n={2}
          title="Template pesan WhatsApp"
          hint="Pesan pertama wajib memakai template yang sudah disetujui di Meta Business Manager. Tulis namanya persis seperti di Meta."
        >
          <div className="grid gap-4 md:grid-cols-2">
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">Nama template</span>
              <input
                className={inputClass}
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder="mis. charcoal_intro"
                required
              />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">Bahasa template</span>
              <select className={inputClass} value={templateLang} onChange={(e) => setTemplateLang(e.target.value)}>
                {LANGUAGES.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label} ({l.value})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="text-xs text-slate-500">
            Untuk uji coba, pakai template bawaan <b>hello_world</b> (bahasa English US) tanpa isian otomatis.
          </p>
        </Step>

        <Step
          n={3}
          title="Isian otomatis"
          hint="Jika template punya bagian yang berbeda per lead, tentukan isinya sesuai urutan bagian tersebut di template. Kosongkan jika template tidak punya bagian yang bisa diganti."
        >
          <div className="space-y-2.5">
            {fills.map((f, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <span className="w-24 shrink-0 text-sm font-medium text-slate-600">Isian ke-{i + 1}</span>
                <select className={`${inputClass} sm:max-w-52`} value={'text' in f ? 'text' : f.field} onChange={(e) => changeFill(i, e.target.value)}>
                  {(Object.keys(FIELD_LABELS) as Field[]).map((field) => (
                    <option key={field} value={field}>
                      {FIELD_LABELS[field]}
                    </option>
                  ))}
                  <option value="text">Teks tetap</option>
                </select>
                {'text' in f && (
                  <input
                    className={inputClass}
                    value={f.text}
                    onChange={(e) => setFills((fs) => fs.map((x, j) => (j === i ? { text: e.target.value } : x)))}
                    placeholder="mis. coconut charcoal"
                    required
                  />
                )}
                <button
                  type="button"
                  onClick={() => setFills((fs) => fs.filter((_, j) => j !== i))}
                  className="rounded-lg px-3 py-2 text-sm text-slate-500 hover:bg-red-50 hover:text-red-600"
                >
                  Hapus
                </button>
              </div>
            ))}
            {fills.length === 0 && <p className="text-sm text-slate-500">Tanpa isian otomatis.</p>}
            {fills.length < 10 && (
              <button
                type="button"
                onClick={() => setFills((fs) => [...fs, { field: fs.length === 0 ? 'name' : 'city' }])}
                className="text-sm font-semibold text-amber-600 hover:text-amber-700"
              >
                + Tambah isian
              </button>
            )}
          </div>

          {fills.length > 0 && previewLead && (
            <div className="rounded-xl bg-amber-50 p-4 text-sm">
              <div className="mb-2 text-xs font-semibold text-amber-800">Contoh untuk {previewLead.name}</div>
              <ul className="space-y-1">
                {fills.map((f, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="w-24 shrink-0 text-slate-500">Isian ke-{i + 1}</span>
                    <span className="font-medium">{fillValue(f, previewLead)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Step>

        <Step n={4} title="Pilih lead" hint="Hanya lead baru dengan nomor yang bisa dihubungi. Setiap lead hanya dikirimi pesan pertama satu kali.">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              className={`${inputClass} sm:max-w-xs`}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Cari nama, kota, atau kategori..."
            />
            <div className="flex items-center gap-4 text-sm">
              <span className="text-slate-500">
                <b className="text-slate-800">{selected.size}</b> dipilih dari {eligibleLeads.length}
              </span>
              {visibleLeads.length > 0 && (
                <button type="button" onClick={toggleVisible} className="font-semibold text-amber-600 hover:text-amber-700">
                  {allVisibleSelected ? 'Batalkan pilihan' : filter ? 'Pilih hasil filter' : 'Pilih semua'}
                </button>
              )}
            </div>
          </div>

          {eligibleLeads.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
              Belum ada lead baru. Cari dan simpan lead dulu di menu Cari Lead.
            </p>
          ) : (
            <div className="max-h-80 overflow-y-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-paper text-xs text-slate-500">
                  <tr className="border-b border-slate-100">
                    <th className="w-10 px-3 py-2" />
                    <th className="px-3 py-2 font-medium">Bisnis</th>
                    <th className="px-3 py-2 font-medium">Kota</th>
                    <th className="hidden px-3 py-2 font-medium md:table-cell">Kategori</th>
                    <th className="px-3 py-2 font-medium">Nomor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleLeads.map((l) => (
                    <tr key={l.id} onClick={() => toggleLead(l.id)} className="cursor-pointer hover:bg-slate-50">
                      <td className="px-3 py-2.5 text-center">
                        <input type="checkbox" checked={selected.has(l.id)} onChange={() => toggleLead(l.id)} onClick={(e) => e.stopPropagation()} aria-label={`Pilih ${l.name}`} />
                      </td>
                      <td className="px-3 py-2.5 font-medium">{l.name}</td>
                      <td className="px-3 py-2.5 text-slate-500">{l.city ?? '-'}</td>
                      <td className="hidden px-3 py-2.5 text-slate-500 md:table-cell">{l.category ?? '-'}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{l.phoneE164}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {visibleLeads.length === 0 && <p className="p-4 text-center text-sm text-slate-500">Tidak ada lead yang cocok.</p>}
            </div>
          )}
        </Step>

        <div className="flex flex-wrap items-center gap-4">
          <button
            type="submit"
            disabled={loading || selected.size === 0}
            className="rounded-xl bg-amber-500 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50"
          >
            {loading ? 'Menyimpan...' : `Mulai kampanye (${selected.size} lead)`}
          </button>
          {message && (
            <span className={`text-sm font-medium ${message.ok ? 'text-emerald-600' : 'text-red-600'}`}>{message.text}</span>
          )}
        </div>
      </form>
    </div>
  )
}
