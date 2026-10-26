import type { Settings } from '@/lib/settings/repo'

export type SendRules = Pick<Settings, 'minDelaySec' | 'maxDelaySec' | 'startHour' | 'endHour'> & { sendAnytime?: boolean }

const SLOT_MS = 15 * 60_000
const MAX_LOOKAHEAD_SLOTS = 4 * 48

export function localHour(date: Date, timeZone: string): number {
  const hour = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(date)
  return Number(hour)
}

export function isWithinWorkingHours(now: Date, timeZone: string | null, rules: SendRules): boolean {
  if (rules.sendAnytime || !timeZone) return true
  const hour = localHour(now, timeZone)
  return hour >= rules.startHour && hour < rules.endHour
}

export function nextWorkingStart(now: Date, timeZone: string, rules: SendRules): Date {
  const base = Math.floor(now.getTime() / SLOT_MS) * SLOT_MS
  for (let i = 1; i <= MAX_LOOKAHEAD_SLOTS; i++) {
    const candidate = new Date(base + i * SLOT_MS)
    if (isWithinWorkingHours(candidate, timeZone, rules)) return candidate
  }
  return new Date(now.getTime() + 24 * 60 * 60_000)
}

export function pickDelayMs(rules: SendRules, rand: () => number = Math.random): number {
  return Math.round((rules.minDelaySec + rand() * (rules.maxDelaySec - rules.minDelaySec)) * 1000)
}