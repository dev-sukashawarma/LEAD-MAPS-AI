import { isAdmin, requestWorkspace } from '@/lib/auth/current-user'
import { DEFAULT_CHATGERCEP_URL } from '@/lib/chatgercep/client'
import { MAIN_WORKSPACE } from '@/lib/workspaces'

type Env = Record<string, string | undefined>

const digits = (phone: string | null | undefined) => (phone ?? '').replace(/\D/g, '')

/** One entry of BUSINESS_KEYS: another business in this app, which is a login of its own. */
type Business = { workspace: string; number: string; sendwia: string | null; chatgercep: string | null; problem: string | null }

/**
 * BUSINESS_KEYS: `<username>=<number>,<swk_...>,<cgk_...>` per business, separated by ";" or new lines. The parts
 * may be in any order. A part that is not understood makes the whole entry a problem: a mistyped ChatGercep key
 * must not quietly turn into paid replies. Messages never repeat what was typed, it may be half a key.
 */
export function businesses(env: Env = process.env): Business[] {
  const found: Business[] = []
  for (const entry of (env.BUSINESS_KEYS ?? '').split(/[;\n]+/)) {
    if (!entry.trim()) continue
    const at = entry.indexOf('=')
    const parts = entry.slice(at + 1).split(',').map((p) => p.trim()).filter(Boolean)
    const business: Business = { workspace: entry.slice(0, Math.max(at, 0)).trim().toLowerCase(), number: '', sendwia: null, chatgercep: null, problem: null }
    let unknown = false
    for (const part of parts) {
      if (part.startsWith('swk_') && !business.sendwia) business.sendwia = part
      else if (part.startsWith('cgk_') && !business.chatgercep) business.chatgercep = part
      else if (/^\+?[\d\s-]{8,20}$/.test(part) && !business.number) business.number = digits(part).replace(/^0/, '62')
      else unknown = true
    }
    if (unknown) business.problem = 'ada isian yang bukan nomor, kunci swk_ atau kunci cgk_'
    else if (!business.number) business.problem = 'nomor WhatsApp-nya belum diisi'
    else if (!business.sendwia) business.problem = 'kunci SendWia (swk_) belum diisi'
    else if (found.some((b) => b.number === business.number)) business.problem = 'nomor ini sudah dipakai bisnis lain'
    if (found.some((b) => b.workspace === business.workspace) || !business.workspace || business.workspace === MAIN_WORKSPACE) {
      console.error('BUSINESS_KEYS: an entry was skipped, its username is missing, "main" or used twice')
      continue
    }
    found.push(business)
  }
  return found
}

/**
 * Keys the server's operator sets in the environment: SENDWIA_API_KEY and CHATGERCEP_KEY for the main workspace
 * (the admin's), BUSINESS_KEYS for others by name. A login must never send from another one's number or spend
 * its balance. Without any (the desktop app, a customer's own server) keys are pasted in the app instead.
 */
export function serverKeys(workspace: string = MAIN_WORKSPACE, env: Env = process.env) {
  const chatgercepUrl = env.CHATGERCEP_URL?.trim() || DEFAULT_CHATGERCEP_URL
  if (workspace === MAIN_WORKSPACE) {
    return { sendwia: env.SENDWIA_API_KEY?.trim() || null, chatgercep: env.CHATGERCEP_KEY?.trim() || null, chatgercepUrl, number: null, problem: null }
  }
  const own = businesses(env).find((b) => b.workspace === workspace)
  return {
    sendwia: own?.sendwia ?? null,
    chatgercep: own?.chatgercep ?? null,
    chatgercepUrl,
    /** The only number this workspace may use, as digits; null: every number of its key that is not another business's. */
    number: own?.number || null,
    problem: own?.problem ? `BUSINESS_KEYS di server untuk ${workspace}: ${own.problem}.` : null,
  }
}

/** Whether a workspace may use a number. Two businesses can share one SendWia account, so its key alone does not tell. */
export function numberFilter(workspace: string, env: Env = process.env): (phone: string | null) => boolean {
  const all = businesses(env)
  const own = all.find((b) => b.workspace === workspace)
  return own ? (phone) => own.number !== '' && digits(phone) === own.number : (phone) => !all.some((b) => b.number !== '' && b.number === digits(phone))
}

/**
 * Who manages the WhatsApp connection of this login:
 * - own: nothing is set on the server, every login pastes its own key
 * - server: set on the server for this login, which only sees how it is doing
 * - closed: set on the server, but not for this login
 */
export type WhatsappAccess = 'own' | 'server' | 'closed'

export async function whatsappAccess(env: Env = process.env): Promise<WhatsappAccess> {
  const main = Boolean(serverKeys(MAIN_WORKSPACE, env).sendwia)
  if (await isAdmin()) return main ? 'server' : 'own'
  const others = businesses(env)
  if (!main && others.length === 0) return 'own'
  const workspace = await requestWorkspace()
  return others.some((b) => b.workspace === workspace) ? 'server' : 'closed'
}
