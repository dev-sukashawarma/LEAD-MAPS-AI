import Link from 'next/link'
import { getDb } from '@/lib/db/client'
import type { Lead } from '@/lib/db/schema'
import { KIND_LABELS, WA_STATUS_LABELS } from '@/lib/leads/csv'
import { countLeadsByKind, listLeads, type LeadKindFilter } from '@/lib/leads/repo'

export const dynamic = 'force-dynamic'

const TABS: { kind: LeadKindFilter; label: string }[] = [
  { kind: 'all', label: 'Semua' },
  { kind: 'business', label: 'Bisnis' },
  { kind: 'investor', label: 'Investor' },
]

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function EmailCell({ lead }: { lead: Lead }) {
  if (lead.email) {
    return (
      <a href={`mailto:${lead.email}`} className="text-amber-600 hover:underline">
        {lead.email}
      </a>
    )
  }
  if (lead.enrichStatus === 'pending') return <span className="text-xs text-slate-400 italic">sedang dicari...</span>
  return <span className="text-slate-400">-</span>
}

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { kind: requested } = await searchParams
  const kind: LeadKindFilter = TABS.some((t) => t.kind === requested) ? (requested as LeadKindFilter) : 'all'
  const db = getDb()
  const leads = listLeads(db, kind)
  const counts = countLeadsByKind(db)
  const pending = leads.filter((l) => l.enrichStatus === 'pending').length

  return (
    <div className="space-y-5 rounded-2xl bg-paper p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Lead tersimpan</h1>
          <p className="text-sm text-slate-500">
            Email dan LinkedIn diambil otomatis dari website tiap lead.
            {pending > 0 && ` ${pending} lead masih diproses.`}
          </p>
        </div>
        <a
          href={`/api/leads/export?kind=${kind}`}
          className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-amber-600"
        >
          Export CSV
        </a>
      </div>

      <nav className="flex gap-1 border-b border-slate-200 text-sm" aria-label="Jenis lead">
        {TABS.map((t) => (
          <Link
            key={t.kind}
            href={t.kind === 'all' ? '/leads' : `/leads?kind=${t.kind}`}
            aria-current={kind === t.kind ? 'page' : undefined}
            className={`-mb-px border-b-2 px-4 py-2.5 font-medium ${
              kind === t.kind ? 'border-amber-500 text-amber-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label} <span className="text-xs text-slate-400">({counts[t.kind]})</span>
          </Link>
        ))}
      </nav>

      {leads.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">
          Belum ada lead di sini.{' '}
          <Link href="/search" className="font-medium text-amber-600">
            Cari lead
          </Link>
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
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
              {leads.map((l) => (
                <tr key={l.id}>
                  <td className="px-3 py-3">
                    <div className="font-medium">{l.name}</div>
                    <div className="text-xs text-slate-500">
                      {l.category ?? '-'}
                      {l.website && (
                        <>
                          {' · '}
                          <a href={l.website} target="_blank" rel="noreferrer" className="hover:text-amber-600 hover:underline">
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
                      {KIND_LABELS[l.kind]}
                    </span>
                  </td>
                  <td className="px-3 py-3">{l.city ?? '-'}</td>
                  <td className="px-3 py-3 whitespace-nowrap">{l.phoneE164 ?? '-'}</td>
                  <td className="px-3 py-3">
                    <EmailCell lead={l} />
                  </td>
                  <td className="px-3 py-3">
                    {l.linkedin ? (
                      <a href={l.linkedin} target="_blank" rel="noreferrer" className="text-amber-600 hover:underline">
                        Profil
                      </a>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">{WA_STATUS_LABELS[l.waStatus] ?? l.waStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
