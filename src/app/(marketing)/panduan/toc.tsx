'use client'

import { useEffect, useState } from 'react'

export type TocItem = { id: string; label: string }

/** Table of contents that highlights the section being read. */
export function Toc({ items }: { items: TocItem[] }) {
  const [active, setActive] = useState(items[0]?.id)

  useEffect(() => {
    const sections = items.map((i) => document.getElementById(i.id)).filter((el): el is HTMLElement => Boolean(el))
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (visible[0]) setActive(visible[0].target.id)
      },
      { rootMargin: '-15% 0px -70% 0px' },
    )
    sections.forEach((s) => observer.observe(s))
    return () => observer.disconnect()
  }, [items])

  return (
    <nav aria-label="Daftar isi" className="space-y-0.5 text-sm">
      {items.map((item, i) => (
        <a
          key={item.id}
          href={`#${item.id}`}
          aria-current={active === item.id ? 'true' : undefined}
          className={`flex gap-3 rounded-lg px-3 py-2 transition ${
            active === item.id ? 'bg-(--gold)/12 font-semibold text-(--gold-hi)' : 'text-(--muted) hover:text-(--text)'
          }`}
        >
          <span className="lp-mono w-5 shrink-0 text-[11px] leading-5 opacity-70">{String(i + 1).padStart(2, '0')}</span>
          <span>{item.label}</span>
        </a>
      ))}
    </nav>
  )
}
