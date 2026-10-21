'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export type ConfirmOptions = {
  title: string
  message?: React.ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** Red confirm button, for removing or disconnecting things. */
  danger?: boolean
  /** Only an OK button, for telling the user something went wrong. */
  notice?: boolean
}

function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Ya, lanjutkan',
  cancelLabel = 'Batal',
  danger,
  notice,
  onConfirm,
  onCancel,
}: ConfirmOptions & { onConfirm: () => void; onCancel: () => void }) {
  const confirmRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    confirmRef.current?.focus()
    // Capture phase, so Escape closes only this dialog and not a side panel behind it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      onCancel()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onCancel])

  // Rendered on <body>, so a table cell or panel around the caller does not restyle it.
  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center p-4 text-left" role="alertdialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Tutup" onClick={onCancel} className="absolute inset-0 cursor-default bg-black/50" />
      <div className="relative w-full max-w-md space-y-4 rounded-2xl bg-paper p-6 shadow-2xl">
        <div className="space-y-1.5">
          <h2 className="text-base font-bold text-slate-800">{title}</h2>
          {message && <div className="text-sm leading-relaxed text-slate-600">{message}</div>}
        </div>
        <div className="flex justify-end gap-2">
          {!notice && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {cancelLabel}
            </button>
          )}
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            className={`rounded-xl px-4 py-2 text-sm font-semibold text-white shadow-sm ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-500 hover:bg-amber-600'
            }`}
          >
            {notice ? 'OK' : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/**
 * A styled replacement for window.confirm/alert: render `dialog` somewhere in the component,
 * then `if (await confirm({ title: 'Hapus?' })) ...`.
 */
export function useConfirm() {
  const [pending, setPending] = useState<{ options: ConfirmOptions; resolve: (ok: boolean) => void } | null>(null)

  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ options, resolve })), [])

  const settle = useCallback(
    (ok: boolean) => {
      pending?.resolve(ok)
      setPending(null)
    },
    [pending],
  )
  const cancel = useCallback(() => settle(false), [settle])

  const dialog = pending ? <ConfirmDialog {...pending.options} onConfirm={() => settle(true)} onCancel={cancel} /> : null
  return { dialog, confirm }
}
