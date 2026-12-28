import { isAdmin } from '@/lib/auth/current-user'
import { DEFAULT_CHATGERCEP_URL } from '@/lib/chatgercep/client'

type Env = Record<string, string | undefined>

/**
 * Keys the server's operator sets in the environment. They belong to the main workspace only (the admin's):
 * another login must never send from the admin's number or spend the admin's balance.
 * Without SENDWIA_API_KEY (the desktop app, a customer's own server) keys are pasted in the app instead.
 */
export function serverKeys(env: Env = process.env) {
  return {
    sendwia: env.SENDWIA_API_KEY?.trim() || null,
    chatgercep: env.CHATGERCEP_KEY?.trim() || null,
    chatgercepUrl: env.CHATGERCEP_URL?.trim() || DEFAULT_CHATGERCEP_URL,
  }
}

/**
 * Who manages the WhatsApp connection of this login:
 * - own: nothing is set on the server, every login pastes its own key
 * - server: set on the server, the admin only sees how it is doing
 * - closed: set on the server, and this login is not the admin
 */
export type WhatsappAccess = 'own' | 'server' | 'closed'

export async function whatsappAccess(env: Env = process.env): Promise<WhatsappAccess> {
  if (!serverKeys(env).sendwia) return 'own'
  return (await isAdmin()) ? 'server' : 'closed'
}
