import Link from 'next/link'
import type { ComponentType, ReactNode, SVGProps } from 'react'
import { ChatIcon, MapPinIcon, MegaphoneIcon, SendIcon, UsersIcon } from '@/components/icons'
import { getCurrentUser } from '@/lib/auth/current-user'
import { getDb } from '@/lib/db/client'
import { getDashboardData } from '@/lib/dashboard/stats'
import { getOutreachQueue } from '@/lib/outreach/queue'
import { ActivityChart } from '../activity-chart'
import { CountUp } from '../count-up'
import { LeadStatusChart } from '../lead-status-chart'

export const dynamic = 'force-dynamic'

const dayFormat = new Intl.DateTimeFormat('id-ID', { day: 'numeric' })
const monthFormat = new Intl.DateTimeFormat('id-ID', { month: 'short' })
const timeFormat = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' })
const countryNames = new Intl.DisplayNames(['id'], { type: 'region' })

const SEARCH_STATUS: Record<string, string> = {
  queued: 'Antri',
  running: 'Berjalan',
  done: 'Selesai',
  failed: 'Gagal',
}

function StatTile({
  icon: Icon,
  value,
  label,
  href,
  alert = false,
}: {
  icon: ComponentType<SVGProps<SVGSVGElement>>
  value: number
  label: string
  href?: string
  alert?: boolean
}) {
  const body = (
    <>
      <span
        className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${
          alert ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-600'
        }`}
      >
        <Icon />
      </span>
      <div className="min-w-0">
        <div className="text-xl font-bold leading-tight">
          <CountUp value={value} />
        </div>
        <div className="truncate text-xs text-slate-500">{label}</div>
      </div>
    </>
  )
  const className = `flex items-center gap-3 rounded-2xl bg-paper p-4 shadow-sm ${alert ? 'ring-1 ring-red-200' : ''}`
  return href ? (
    <Link href={href} className={`${className} transition-colors hover:bg-slate-50`}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  )
}

function DateBadge({ date }: { date: Date }) {
  return (
    <span className="grid h-11 w-10 shrink-0 place-items-center rounded-lg border border-amber-200 bg-amber-50 text-amber-700">
      <span className="text-sm leading-none font-bold">{dayFormat.format(date)}</span>
      <span className="text-[10px] leading-none uppercase">{monthFormat.format(date)}</span>
    </span>
  )
}

function ActivitySection({ title, href, empty, children }: { title: string; href: string; empty: string; children: ReactNode[] }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{title}</h3>
        <Link href={href} className="text-xs font-medium text-amber-600 hover:text-amber-700">
          Lihat semua
        </Link>
      </div>
      {children.length > 0 ? (
        <ul className="space-y-2.5">{children}</ul>
      ) : (
        <p className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500">{empty}</p>
      )}
    </section>
  )
}

export default async function DashboardPage() {
  const username = (await getCurrentUser()) ?? 'Pengguna'
  const db = await getDb()
  const data = getDashboardData(db)
  const queue = getOutreachQueue(db)
  const waiting = data.totals.waiting

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">Dashboard</h1>

        <section className="relative overflow-hidden rounded-2xl bg-amber-500 p-6 text-white shadow-sm md:p-8">
          <div className="relative z-10 max-w-xl space-y-2">
            <h2 className="text-2xl font-semibold">Selamat datang kembali, {username}!</h2>
            <p className="text-sm text-white/85">
              {waiting > 0
                ? `Ada ${waiting} chat yang menunggu balasanmu di WhatsApp AI.`
                : 'Cari lead baru, lalu biarkan AI memulai chat WhatsApp dengan mereka.'}
            </p>
            <div className="flex flex-wrap gap-3 pt-3">
              <Link href="/search" className="rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-stone-900 shadow-sm hover:bg-white/90">
                Cari lead baru
              </Link>
              <Link href="/inbox" className="rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-stone-900 shadow-sm hover:bg-white/90">
                {waiting > 0 ? 'Buka WhatsApp AI' : 'Mulai chat AI'}
              </Link>
            </div>
          </div>
          <div className="absolute top-1/2 right-8 hidden h-36 w-36 -translate-y-1/2 place-items-center rounded-full border-[10px] border-white/25 md:grid">
            <span className="grid h-20 w-20 place-items-center rounded-full bg-white/20">
              <MapPinIcon width={40} height={40} />
            </span>
          </div>
        </section>

        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          <StatTile icon={UsersIcon} value={data.totals.leads} label="Lead tersimpan" href="/leads" />
          <StatTile icon={SendIcon} value={data.totals.messagesSent} label="Pesan terkirim" />
          <StatTile icon={ChatIcon} value={data.totals.repliesReceived} label="Balasan masuk" href="/inbox" />
          <StatTile icon={MegaphoneIcon} value={waiting} label="Perlu dibalas" href="/inbox" alert={waiting > 0} />
        </div>

        <section className="rounded-2xl bg-paper p-6 shadow-sm">
          <div className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">Aktivitas 14 hari terakhir</h2>
            <span className="text-xs text-slate-500">
              {queue.pending > 0 ? `${queue.pending} pesan pembuka menunggu dikirim · ` : ''}Waktu WIB
            </span>
          </div>
          <div className="grid gap-8 md:grid-cols-2">
            <ActivityChart
              title="Lead baru"
              series={[{ key: 'leads', label: 'Lead baru', color: 'var(--color-series-1)' }]}
              data={data.daily.map((d) => ({ day: d.day, values: { leads: d.leads } }))}
            />
            <ActivityChart
              title="Pesan WhatsApp"
              series={[
                { key: 'sent', label: 'Terkirim', color: 'var(--color-series-2)' },
                { key: 'replies', label: 'Balasan', color: 'var(--color-series-3)' },
              ]}
              data={data.daily.map((d) => ({ day: d.day, values: { sent: d.sent, replies: d.replies } }))}
            />
          </div>
        </section>

        <section className="rounded-2xl bg-paper p-6 shadow-sm">
          <div className="mb-6 flex items-center justify-between">
            <h2 className="font-semibold">Status lead</h2>
            <span className="text-sm font-semibold">{data.totals.leads} lead</span>
          </div>
          {data.totals.leads > 0 ? (
            <LeadStatusChart groups={data.leadStatus} />
          ) : (
            <p className="py-8 text-center text-sm text-slate-500">
              Belum ada lead tersimpan.{' '}
              <Link href="/search" className="font-medium text-amber-600">
                Cari lead pertama
              </Link>
            </p>
          )}
        </section>
      </div>

      <aside className="space-y-7 rounded-2xl bg-cream p-5 md:p-6">
        <h2 className="text-xl font-bold">Aktivitas</h2>

        <ActivitySection title="Pencarian terbaru" href="/search" empty="Belum ada pencarian.">
          {data.recentSearches.map((s) => (
            <li key={s.id} className="flex items-center gap-3 rounded-xl bg-paper p-3 shadow-sm">
              <DateBadge date={s.createdAt} />
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{s.keyword}</div>
                <div className="truncate text-xs text-slate-500">
                  {s.outlet ? `sekitar ${s.outlet.name}, ` : s.city ? `${s.city}, ` : ''}
                  {countryNames.of(s.country) ?? s.country} · {s.resultCount} hasil · {SEARCH_STATUS[s.status]}
                </div>
              </div>
            </li>
          ))}
        </ActivitySection>

        <ActivitySection title="Perlu dibalas" href="/inbox" empty="Tidak ada chat yang menunggu balasanmu.">
          {data.waitingChats.map((c) => (
            <li key={c.conversationId}>
              <Link href="/inbox" className="flex items-center gap-3 rounded-xl bg-paper p-3 shadow-sm ring-1 ring-red-200 hover:bg-slate-50">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-red-50 text-sm font-bold text-red-800 uppercase">
                  {c.leadName.slice(0, 1)}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 truncate text-sm font-semibold">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" aria-hidden />
                    <span className="truncate">{c.leadName}</span>
                  </div>
                  <div className="truncate text-xs text-slate-500">{c.lastMessage ?? '-'}</div>
                </div>
              </Link>
            </li>
          ))}
        </ActivitySection>

        <ActivitySection title="Balasan terbaru" href="/inbox" empty="Belum ada balasan dari lead.">
          {data.latestReplies.map((r, i) => (
            <li key={`${r.conversationId}-${i}`}>
              <Link href="/inbox" className="flex items-center gap-3 rounded-xl bg-paper p-3 shadow-sm hover:bg-amber-50">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-amber-100 text-sm font-bold text-amber-800 uppercase">
                  {r.leadName.slice(0, 1)}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">{r.leadName}</div>
                  <div className="truncate text-xs text-slate-500">
                    <ChatIcon width={12} height={12} className="mr-1 inline" />
                    {timeFormat.format(r.createdAt)} · {r.body}
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ActivitySection>
      </aside>
    </div>
  )
}
