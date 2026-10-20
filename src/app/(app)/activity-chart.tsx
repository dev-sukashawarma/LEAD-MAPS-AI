'use client'

import { useState } from 'react'

export type ChartSeries = { key: string; label: string; color: string }
export type ChartDay = { day: string; values: Record<string, number> }

const PLOT_HEIGHT = 150
const shortDay = new Intl.DateTimeFormat('id-ID', { day: 'numeric', timeZone: 'UTC' })
const longDay = new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const asDate = (day: string) => new Date(`${day}T00:00:00Z`)

/** Round the top tick up to 2 × a 1/2/5 step so the gridlines land on clean numbers. */
function niceScale(max: number): { top: number; step: number } {
  if (max <= 2) return { top: 2, step: 1 }
  const raw = max / 2
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power
  return { top: step * 2, step }
}

/** Grouped columns per day that grow in on load, with a per-day hover/focus tooltip. */
export function ActivityChart({ title, series, data }: { title: string; series: ChartSeries[]; data: ChartDay[] }) {
  const [active, setActive] = useState<number | null>(null)
  const max = Math.max(0, ...data.flatMap((d) => series.map((s) => d.values[s.key] ?? 0)))
  const { top, step } = niceScale(max)
  const ticks = [0, step, top]
  const totals = series.map((s) => data.reduce((sum, d) => sum + (d.values[s.key] ?? 0), 0))
  const barWidth = series.length > 1 ? 'w-[min(10px,40%)]' : 'w-[min(18px,70%)]'

  return (
    <figure className="min-w-0 space-y-3">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-sm font-semibold">{title}</span>
        {series.length > 1 ? (
          <span className="flex gap-3 text-xs text-slate-500">
            {series.map((s, i) => (
              <span key={s.key} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
                {s.label} <b className="font-semibold text-slate-700">{totals[i].toLocaleString('id-ID')}</b>
              </span>
            ))}
          </span>
        ) : (
          <span className="text-xs text-slate-500">
            Total <b className="font-semibold text-slate-700">{totals[0].toLocaleString('id-ID')}</b>
          </span>
        )}
      </figcaption>

      <div className="flex gap-2">
        {/* Y axis */}
        <div className="relative w-8 shrink-0 text-right text-[10px] tabular-nums text-slate-400" style={{ height: PLOT_HEIGHT }} aria-hidden>
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: PLOT_HEIGHT - (t / top) * PLOT_HEIGHT }}>
              {t}
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          <div className="relative" style={{ height: PLOT_HEIGHT }} onPointerLeave={() => setActive(null)}>
            {ticks.map((t) => (
              <div
                key={t}
                aria-hidden
                className="absolute inset-x-0 border-t border-slate-100"
                style={{ top: PLOT_HEIGHT - (t / top) * PLOT_HEIGHT }}
              />
            ))}

            <div className="absolute inset-0 flex" aria-hidden>
              {data.map((d, i) => (
                <div
                  key={d.day}
                  tabIndex={0}
                  onPointerEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className={`relative flex flex-1 items-end justify-center gap-0.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                    active === i ? 'bg-slate-50' : ''
                  }`}
                >
                  {series.map((s) => {
                    const v = d.values[s.key] ?? 0
                    if (v === 0) return <span key={s.key} className={barWidth} />
                    return (
                      <span
                        key={s.key}
                        className={`anim-grow-up rounded-t-[4px] ${barWidth}`}
                        style={{
                          height: Math.max((v / top) * PLOT_HEIGHT, 3),
                          background: s.color,
                          animationDelay: `${i * 35}ms`,
                        }}
                      />
                    )
                  })}
                </div>
              ))}
            </div>

            {active !== null && (
              <div
                role="status"
                className="pointer-events-none absolute -top-2 z-10 min-w-32 whitespace-nowrap rounded-lg border border-slate-200 bg-paper px-3 py-2 text-xs shadow-lg"
                style={{
                  left: `${((active + 0.5) / data.length) * 100}%`,
                  transform: `translate(${active < data.length / 2 ? '-20%' : '-80%'}, -100%)`,
                }}
              >
                <div className="mb-1 font-medium text-slate-500">{longDay.format(asDate(data[active].day))}</div>
                {series.map((s) => (
                  <div key={s.key} className="flex items-center gap-2">
                    <span className="h-0.5 w-3 rounded-full" style={{ background: s.color }} aria-hidden />
                    <b className="font-semibold text-slate-800">{(data[active].values[s.key] ?? 0).toLocaleString('id-ID')}</b>
                    <span className="text-slate-500">{s.label}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* X axis: every other day keeps 14 labels from crowding */}
          <div className="mt-1.5 flex text-[10px] tabular-nums text-slate-400" aria-hidden>
            {data.map((d, i) => (
              <span key={d.day} className="flex-1 text-center">
                {(data.length - 1 - i) % 2 === 0 ? shortDay.format(asDate(d.day)) : ''}
              </span>
            ))}
          </div>
        </div>
      </div>

      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th>Tanggal</th>
            {series.map((s) => (
              <th key={s.key}>{s.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.day}>
              <td>{longDay.format(asDate(d.day))}</td>
              {series.map((s) => (
                <td key={s.key}>{d.values[s.key] ?? 0}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
