import type { Db } from '@/lib/db/client'
import { releaseDeferredSends } from '@/lib/queue/release'
import { getSettings, settingsConflict, updateSettings, type Settings } from './repo'

/** Saves a settings change after checking it against the values it leaves unchanged. */
export function applySettings(db: Db, patch: Partial<Settings>): { ok: true; settings: Settings } | { ok: false; error: string } {
  const before = getSettings(db)
  const conflict = settingsConflict({ ...before, ...patch })
  if (conflict) return { ok: false, error: conflict }
  const updated = updateSettings(db, patch)
  // New sending hours or daily cap settings apply to what is already queued, not only to new batches.
  if (
    updated.sendAnytime !== before.sendAnytime ||
    updated.startHour !== before.startHour ||
    updated.endHour !== before.endHour ||
    updated.unlimitedDaily !== before.unlimitedDaily ||
    updated.dailyCap !== before.dailyCap
  ) {
    releaseDeferredSends(db)
  }
  return { ok: true, settings: updated }
}
