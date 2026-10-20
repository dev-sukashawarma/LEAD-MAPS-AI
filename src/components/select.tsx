'use client'

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'

export type SelectOption = { value: string; label: string; hint?: string }

type Props = {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  ariaLabel?: string
  disabled?: boolean
  placeholder?: string
  /** Show a filter box; defaults to on for long lists. */
  searchable?: boolean
  className?: string
}

const SEARCH_THRESHOLD = 12

/**
 * Themed dropdown. Native <select> popups are drawn by the OS and ignore the app's
 * colours, so the list here is our own: same width as the trigger, light/dark aware.
 */
export function Select({ value, onChange, options, ariaLabel, disabled, placeholder = 'Pilih...', searchable, className = '' }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listId = useId()

  const withSearch = searchable ?? options.length > SEARCH_THRESHOLD
  const selected = options.find((o) => o.value === value)

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    // Names starting with the query first, then a word starting with it, then anywhere.
    const rank = (label: string) => {
      const l = label.toLowerCase()
      if (l.startsWith(q)) return 0
      if (l.split(/[\s(/-]+/).some((w) => w.startsWith(q))) return 1
      return l.includes(q) ? 2 : -1
    }
    return options
      .map((o, i) => ({ o, i, r: rank(o.label) }))
      .filter((x) => x.r >= 0)
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .map((x) => x.o)
  }, [options, query])

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActive(Math.max(0, options.findIndex((o) => o.value === value)))
    if (withSearch) setTimeout(() => searchRef.current?.focus(), 0)
  }, [open, options, value, withSearch])

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  function choose(option: SelectOption | undefined) {
    if (!option) return
    onChange(option.value)
    setOpen(false)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault()
        setOpen(true)
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(i + 1, visible.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(visible[active])
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} className={`relative ${className}`} onKeyDown={onKeyDown}>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2 rounded-xl border bg-paper py-2.5 pr-3.5 pl-3.5 text-left text-sm transition outline-none disabled:cursor-not-allowed disabled:opacity-60 ${
          open ? 'border-amber-400 ring-4 ring-amber-100' : 'border-slate-200 hover:border-slate-300 focus-visible:border-amber-400 focus-visible:ring-4 focus-visible:ring-amber-100'
        }`}
      >
        <span className={`truncate ${selected ? '' : 'text-slate-400'}`}>
          {selected ? selected.label : placeholder}
          {selected?.hint && <span className="ml-1.5 text-slate-500">· {selected.hint}</span>}
        </span>
        <svg
          viewBox="0 0 20 20"
          width={16}
          height={16}
          aria-hidden="true"
          className={`shrink-0 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`}
        >
          <path d="M5 7.5 10 12.5 15 7.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div className="absolute top-full right-0 left-0 z-40 mt-2 overflow-hidden rounded-xl border border-slate-200 bg-paper shadow-xl shadow-black/10">
          {withSearch && (
            <div className="border-b border-slate-100 p-2">
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setActive(0)
                }}
                placeholder="Cari..."
                aria-label="Cari pilihan"
                className="w-full rounded-lg bg-slate-50 px-3 py-2 text-sm outline-none placeholder:text-slate-400 focus:ring-2 focus:ring-amber-100"
              />
            </div>
          )}
          <ul ref={listRef} id={listId} role="listbox" aria-label={ariaLabel} className="max-h-72 overflow-y-auto p-1.5">
            {visible.map((o, i) => {
              const isSelected = o.value === value
              return (
                <li
                  key={o.value}
                  role="option"
                  aria-selected={isSelected}
                  data-index={i}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(o)}
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm ${
                    i === active ? 'bg-amber-50 text-slate-900' : ''
                  } ${isSelected ? 'font-semibold text-amber-700' : ''}`}
                >
                  <span className="truncate">
                    {o.label}
                    {o.hint && <span className="ml-1.5 font-normal text-slate-500">· {o.hint}</span>}
                  </span>
                  {isSelected && (
                    <svg viewBox="0 0 20 20" width={16} height={16} aria-hidden="true" className="shrink-0">
                      <path d="m4.5 10.5 3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </li>
              )
            })}
            {visible.length === 0 && <li className="px-3 py-6 text-center text-sm text-slate-500">Tidak ditemukan</li>}
          </ul>
        </div>
      )}
    </div>
  )
}
