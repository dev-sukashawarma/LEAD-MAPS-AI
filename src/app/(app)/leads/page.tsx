import Link from 'next/link'
import { getDb } from '@/lib/db/client'
import { countLeadsByKind, countPendingEnrichment, pageLeads, type LeadKindFilter } from '@/lib/leads/repo'
import { getOutreachQueue } from '@/lib/outreach/queue'
import { DeleteAllLeadsButton } from './delete-all-button'
import { LeadsTable } from './leads-table'

export const dynamic = 'force-dynamic'

const PAGE_SIZE = 15

const TABS: { kind: LeadKindFilter; label: string }[] = [
  { kind: 'all', label: 'Semua' },
  { kind: 'business', label: 'Bisnis' },
  { kind: 'investor', label: 'Investor' },
]

const integer = new Intl.NumberFormat('id-ID')

/** /leads URL that keeps the current tab and search; page 1 is left out. */
function leadsHref({ kind, q, page }: { kind: LeadKindFilter; q: string; page?: number }): string {
  const params = new URLSearchParams()
  if (kind !== 'all') params.set('kind', kind)
  if (q) params.set('q', q)
  if (page && page > 1) params.set('page', String(page))
  const query = params.toString()
  return query ? `/leads?${query}` : '/leads'
}

/** Page numbers to show: first, last and two either side of the current one, with gaps as null. */
function pageWindow(page: number, pages: number): (number | null)[] {
  const wanted = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2].filter((p) => p >= 1 && p <= pages))
  const sorted = [...wanted].sort((a, b) => a - b)
  const out: (number | null)[] = []
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) out.push(null)
    out.push(p)
  })
  return out
}

function Pagination({ kind, q, page, pages }: { kind: LeadKindFilter; q: string; page: number; pages: number }) {
  if (pages <= 1) return null
  const base = 'grid h-9 min-w-9 place-items-center rounded-lg px-3 text-sm font-medium'
  const step = (target: number, label: string) =>
    target < 1 || target > pages ? (
      <span className={`${base} text-slate-300`} aria-disabled>
        {label}
      </span>
    ) : (
      <Link href={leadsHref({ kind, q, page: target })} className={`${base} text-slate-600 hover:bg-slate-100`}>
        {label}
      </Link>
    )
  return (
    <nav className="flex flex-wrap items-center gap-1" aria-label="Halaman">
      {step(page - 1, '‹ Sebelumnya')}
      {pageWindow(page, pages).map((p, i) =>
        p === null ? (
          <span key={`gap-${i}`} className="px-1 text-slate-400">
            …
          </span>
        ) : p === page ? (
          <span key={p} aria-current="page" className={`${base} bg-amber-500 text-white`}>
            {p}
          </span>
        ) : (
          <Link key={p} href={leadsHref({ kind, q, page: p })} className={`${base} text-slate-600 hover:bg-slate-100`}>
            {p}
          </Link>
        ),
      )}
      {step(page + 1, 'Berikutnya ›')}
    </nav>
  )
}

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; q?: string; page?: string }>
}) {
  const { kind: requested, q: rawQuery, page: rawPage } = await searchParams
  const kind: LeadKindFilter = TABS.some((t) => t.kind === requested) ? (requested as LeadKindFilter) : 'all'
  const q = (rawQuery ?? '').trim().slice(0, 100)
  const db = await getDb()
  const result = pageLeads(db, { kind, q, page: Number(rawPage) || 1, pageSize: PAGE_SIZE })
  const counts = countLeadsByKind(db)
  const pending = countPendingEnrichment(db)
  const queue = getOutreachQueue(db)
  const from = result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1
  const to = (result.page - 1) * result.pageSize + result.rows.length
  const exportParams = new URLSearchParams({ kind, ...(q ? { q } : {}) })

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
        <div className="flex flex-wrap items-center gap-2">
          {result.total > 0 && (
            <DeleteAllLeadsButton
              kind={kind}
              q={q}
              total={result.total}
              scope={`${q ? `hasil pencarian “${q}” di ` : ''}tab ${TABS.find((t) => t.kind === kind)!.label}`}
            />
          )}
          <a
            href={`/api/leads/export?${exportParams}`}
            className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-amber-600"
          >
            Export CSV
          </a>
        </div>
      </div>

      <nav className="flex gap-1 border-b border-slate-200 text-sm" aria-label="Jenis lead">
        {TABS.map((t) => (
          <Link
            key={t.kind}
            href={leadsHref({ kind: t.kind, q })}
            aria-current={kind === t.kind ? 'page' : undefined}
            className={`-mb-px border-b-2 px-4 py-2.5 font-medium ${
              kind === t.kind ? 'border-amber-500 text-amber-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label} <span className="text-xs text-slate-400">({counts[t.kind]})</span>
          </Link>
        ))}
      </nav>

      <form action="/leads" role="search" className="flex flex-wrap items-center gap-2">
        {kind !== 'all' && <input type="hidden" name="kind" value={kind} />}
        <label className="relative min-w-60 flex-1">
          <span className="sr-only">Cari lead</span>
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            type="search"
            name="q"
            defaultValue={q}
            maxLength={100}
            placeholder="Cari lead..."
            className="w-full rounded-xl border border-slate-200 bg-paper py-2.5 pr-3.5 pl-10 text-sm focus:border-amber-400 focus:ring-2 focus:ring-amber-200 focus:outline-none"
          />
        </label>
        <button type="submit" className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-amber-600">
          Cari
        </button>
        {q && (
          <Link href={leadsHref({ kind, q: '' })} className="rounded-xl px-3 py-2.5 text-sm font-medium text-slate-500 hover:text-slate-800">
            Reset
          </Link>
        )}
      </form>

      {result.total === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">
          {q ? (
            <>
              Tidak ada lead yang cocok dengan “{q}”.{' '}
              <Link href={leadsHref({ kind, q: '' })} className="font-medium text-amber-600">
                Tampilkan semua
              </Link>
            </>
          ) : (
            <>
              Belum ada lead di sini.{' '}
              <Link href="/search" className="font-medium text-amber-600">
                Cari lead
              </Link>
            </>
          )}
        </p>
      ) : (
        <>
          <LeadsTable leads={result.rows} />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <p className="text-sm text-slate-500">
              Menampilkan <b className="text-slate-800">{integer.format(from)}–{integer.format(to)}</b> dari{' '}
              <b className="text-slate-800">{integer.format(result.total)}</b> lead
              {q && <> untuk “{q}”</>}
            </p>
            <Pagination kind={kind} q={q} page={result.page} pages={result.pages} />
          </div>
        </>
      )}
    </div>
  )
}
