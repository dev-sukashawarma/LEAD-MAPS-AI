import Link from 'next/link'
import { getDb } from '@/lib/db/client'
import { countLeadsByKind, listLeads, type LeadKindFilter } from '@/lib/leads/repo'
import { getOutreachQueue } from '@/lib/outreach/queue'
import { LeadsTable } from './leads-table'

export const dynamic = 'force-dynamic'

const TABS: { kind: LeadKindFilter; label: string }[] = [
  { kind: 'all', label: 'Semua' },
  { kind: 'business', label: 'Bisnis' },
  { kind: 'investor', label: 'Investor' },
]

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { kind: requested } = await searchParams
  const kind: LeadKindFilter = TABS.some((t) => t.kind === requested) ? (requested as LeadKindFilter) : 'all'
  const db = getDb()
  const leads = listLeads(db, kind)
  const counts = countLeadsByKind(db)
  const pending = leads.filter((l) => l.enrichStatus === 'pending').length
  const queue = getOutreachQueue(db)

  return (
    <div className="space-y-5 rounded-2xl bg-paper p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Lead tersimpan</h1>
          <p className="text-sm text-slate-500">
            Email dan LinkedIn diambil otomatis dari website tiap lead.
            {pending > 0 && ` ${pending} lead masih diproses.`}
          </p>
          <p className="text-sm text-slate-500">
            Chat AI: <b className="text-slate-800">{queue.pending}</b> menunggu · <b className="text-slate-800">{queue.sentLast24h}</b> terkirim 24 jam terakhir
            {queue.failed > 0 && <> · {queue.failed} gagal</>}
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
        <LeadsTable leads={leads} />
      )}
    </div>
  )
}
