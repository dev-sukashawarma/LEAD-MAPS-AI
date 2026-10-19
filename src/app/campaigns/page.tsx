'use client'

import { useEffect, useState, type FormEvent } from 'react'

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

const inputClass =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-200'

export default function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [eligibleLeads, setEligibleLeads] = useState<EligibleLead[]>([])
  const [name, setName] = useState('')
  const [templateName, setTemplateName] = useState('')
  const [templateLang, setTemplateLang] = useState('en_US')
  const [var1Field, setVar1Field] = useState<'name' | 'city' | 'category'>('name')
  const [var2Field, setVar2Field] = useState<'name' | 'city' | 'category'>('city')
  const [selectedLeads, setSelectedLeads] = useState<Set<number>>(new Set())
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const loadData = () => {
    fetch('/api/campaigns')
      .then((r) => r.json())
      .then((data) => {
        setCampaigns(data.campaigns || [])
        setEligibleLeads(data.eligibleLeads || [])
      })
      .catch(() => {})
  }

  useEffect(() => {
    loadData()
    const timer = setInterval(loadData, 5000)
    return () => clearInterval(timer)
  }, [])

  const toggleLead = (id: number) => {
    setSelectedLeads((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const allSelected = eligibleLeads.length > 0 && selectedLeads.size === eligibleLeads.length

  const toggleStatus = async (id: number, currentStatus: string) => {
    const nextStatus = currentStatus === 'running' ? 'paused' : 'running'
    await fetch(`/api/campaigns/${id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    })
    loadData()
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setMessage(null)
    setLoading(true)
    const res = await fetch('/api/campaigns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        templateName,
        templateLang,
        variables: [
          { field: var1Field },
          { field: var2Field },
        ],
        leadIds: [...selectedLeads],
      }),
    })
    const data = await res.json()
    setLoading(false)
    if (!res.ok) {
      setMessage(data.error || 'Gagal membuat kampanye')
      return
    }
    setMessage(`Kampanye berhasil dibuat! ${data.queued} lead dimasukkan ke antrian.`)
    setName('')
    setSelectedLeads(new Set())
    loadData()
  }

  return (
    <div className="space-y-8 rounded-2xl bg-[#fffdf7] p-6 shadow-sm">
      {/* Existing Campaigns Section */}
      <section className="space-y-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-800">Daftar Kampanye Outreach</h1>
        {campaigns.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
            Belum ada kampanye. Buat kampanye pertama di bawah.
          </p>
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-4 py-3">Nama Kampanye</th>
                  <th className="px-3 py-3">Template</th>
                  <th className="px-3 py-3">Terkirim</th>
                  <th className="px-3 py-3">Antri</th>
                  <th className="px-3 py-3">Gagal</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {campaigns.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-3 font-semibold text-slate-800">{c.name}</td>
                    <td className="px-3 py-3 text-slate-600">
                      {c.templateName} <span className="text-xs text-slate-400">({c.templateLang})</span>
                    </td>
                    <td className="px-3 py-3 font-medium text-emerald-600">{c.sent}</td>
                    <td className="px-3 py-3 font-medium text-amber-600">{c.pending}</td>
                    <td className="px-3 py-3 font-medium text-red-600">{c.failed}</td>
                    <td className="px-3 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          c.status === 'running'
                            ? 'bg-emerald-100 text-emerald-800'
                            : c.status === 'paused'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {c.status === 'running' ? 'Berjalan' : c.status === 'paused' ? 'Dijeda' : 'Selesai'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {c.status !== 'done' && (
                        <button
                          onClick={() => toggleStatus(c.id, c.status)}
                          className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {c.status === 'running' ? 'Jeda' : 'Lanjutkan'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* New Campaign Form */}
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white/70 p-6">
        <h2 className="text-lg font-semibold text-slate-800">Buat Kampanye Baru</h2>
        <form onSubmit={submit} className="space-y-5">
          <div className="grid gap-4 md:grid-cols-3">
            <label className="space-y-1 text-sm">
              <span className="font-medium text-slate-700">Nama Kampanye</span>
              <input
                className={inputClass}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="mis. UAE Charcoal Buyers"
                required
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium text-slate-700">Nama Template WA</span>
              <input
                className={inputClass}
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder="mis. intro_product"
                required
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium text-slate-700">Bahasa Template</span>
              <input
                className={inputClass}
                value={templateLang}
                onChange={(e) => setTemplateLang(e.target.value)}
                placeholder="mis. en_US atau id"
                required
              />
            </label>
          </div>

          <div className="grid gap-4 md:grid-cols-2 rounded-lg bg-amber-50/50 p-4 border border-amber-100">
            <label className="space-y-1 text-sm">
              <span className="font-medium text-amber-900">Variabel 1 {'{{1}}'}</span>
              <select
                className={inputClass}
                value={var1Field}
                onChange={(e) => setVar1Field(e.target.value as 'name' | 'city' | 'category')}
              >
                <option value="name">Nama Bisnis</option>
                <option value="city">Kota</option>
                <option value="category">Kategori</option>
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium text-amber-900">Variabel 2 {'{{2}}'}</span>
              <select
                className={inputClass}
                value={var2Field}
                onChange={(e) => setVar2Field(e.target.value as 'name' | 'city' | 'category')}
              >
                <option value="city">Kota</option>
                <option value="name">Nama Bisnis</option>
                <option value="category">Kategori</option>
              </select>
            </label>
          </div>

          {/* Lead Selection Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-slate-700">
                Pilih Lead Siap Kontak ({selectedLeads.size} dipilih dari {eligibleLeads.length} lead baru)
              </span>
              {eligibleLeads.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedLeads(allSelected ? new Set() : new Set(eligibleLeads.map((l) => l.id)))
                  }
                  className="text-xs font-semibold text-amber-600 hover:text-amber-700"
                >
                  {allSelected ? 'Batal Pilih Semua' : 'Pilih Semua'}
                </button>
              )}
            </div>

            {eligibleLeads.length === 0 ? (
              <p className="rounded-lg border border-slate-100 bg-white p-4 text-center text-xs text-slate-500">
                Tidak ada lead baru yang siap dikontak. Cari dan simpan lead terlebih dahulu di menu Cari Lead.
              </p>
            ) : (
              <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full text-left text-sm">
                  <tbody className="divide-y divide-slate-100">
                    {eligibleLeads.map((l) => (
                      <tr key={l.id} className="hover:bg-slate-50">
                        <td className="w-10 px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={selectedLeads.has(l.id)}
                            onChange={() => toggleLead(l.id)}
                          />
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-800">{l.name}</td>
                        <td className="px-3 py-2 text-slate-500">{l.city ?? '-'}</td>
                        <td className="px-3 py-2 text-slate-500">{l.category ?? '-'}</td>
                        <td className="px-3 py-2 text-slate-600">{l.phoneE164}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="flex items-center gap-4">
            <button
              type="submit"
              disabled={loading || selectedLeads.size === 0}
              className="rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-white shadow hover:bg-amber-600 disabled:opacity-50"
            >
              {loading ? 'Menyimpan...' : `Mulai Kampanye (${selectedLeads.size} lead)`}
            </button>
            {message && <span className="text-sm font-medium text-slate-700">{message}</span>}
          </div>
        </form>
      </section>
    </div>
  )
}