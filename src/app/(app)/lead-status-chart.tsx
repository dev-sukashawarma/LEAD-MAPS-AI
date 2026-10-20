import type { LeadStatusGroup } from '@/lib/dashboard/stats'

// Fixed slot per status so a status keeps its color even when others are zero.
const SERIES: Record<LeadStatusGroup['key'], string> = {
  new: 'var(--color-series-1)',
  contacted: 'var(--color-series-2)',
  unreachable: 'var(--color-series-3)',
  no_phone: 'var(--color-series-4)',
}

const RADIUS = 70
const STROKE = 24
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
const GAP = 2

export function LeadStatusChart({ groups }: { groups: LeadStatusGroup[] }) {
  const total = groups.reduce((sum, g) => sum + g.count, 0)
  const visible = groups.filter((g) => g.count > 0)
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0)

  let offset = 0
  const segments = visible.map((g) => {
    const length = (g.count / total) * CIRCUMFERENCE
    const gap = visible.length > 1 ? GAP : 0
    const segment = { group: g, dash: Math.max(length - gap, 0.5), offset }
    offset += length
    return segment
  })

  return (
    <div className="flex flex-col items-center gap-8 sm:flex-row">
      <svg viewBox="0 0 180 180" className="h-44 w-44 shrink-0 -rotate-90" role="img" aria-label={`Status ${total} lead`}>
        <circle cx="90" cy="90" r={RADIUS} fill="none" stroke="var(--color-slate-100)" strokeWidth={STROKE} />
        {segments.map(({ group, dash, offset: start }, i) => (
          <circle
            key={group.key}
            cx="90"
            cy="90"
            r={RADIUS}
            fill="none"
            stroke={SERIES[group.key]}
            strokeWidth={STROKE}
            strokeDashoffset={-start}
            style={{ strokeDasharray: `${dash} ${CIRCUMFERENCE - dash}`, animationDelay: `${i * 120}ms` }}
            className="anim-donut transition-opacity hover:opacity-80"
          >
            <title>{`${group.label}: ${group.count} (${pct(group.count)}%)`}</title>
          </circle>
        ))}
        <text x="90" y="90" textAnchor="middle" dominantBaseline="central" transform="rotate(90 90 90)" className="fill-slate-800 text-[28px] font-bold">
          {total}
        </text>
      </svg>

      <ul className="w-full space-y-4">
        {groups.map((g) => (
          <li key={g.key} className="space-y-1.5">
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 font-medium">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: SERIES[g.key] }} />
                {g.label}
              </span>
              <span className="font-semibold">
                {g.count} <span className="font-normal text-slate-500">· {pct(g.count)}%</span>
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-100">
              <div
                className="anim-grow-right h-1.5 rounded-full"
                style={{ width: `${pct(g.count)}%`, background: SERIES[g.key], animationDelay: `${300 + groups.indexOf(g) * 100}ms` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
