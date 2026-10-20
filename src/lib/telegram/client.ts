/** The part of a Telegram Bot API update this app reads. */
export type TelegramUpdate = {
  update_id: number
  message?: {
    chat: { id: number; first_name?: string; last_name?: string; username?: string; title?: string }
    text?: string
  }
}

export interface TelegramClient {
  getMe(): Promise<{ username: string }>
  getUpdates(offset: number): Promise<TelegramUpdate[]>
  sendMessage(chatId: number, html: string): Promise<void>
}

export class TelegramApiError extends Error {
  constructor(method: string, description: string) {
    super(`Telegram ${method}: ${description}`)
    this.name = 'TelegramApiError'
  }
}

export function createTelegramClient(token: string, fetchImpl: typeof fetch = globalThis.fetch): TelegramClient {
  async function call<T>(method: string, body: Record<string, unknown>): Promise<T> {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string }
    if (!data.ok) throw new TelegramApiError(method, data.description ?? `HTTP ${res.status}`)
    return data.result as T
  }

  return {
    getMe: () => call('getMe', {}),
    // timeout 0: return at once, the worker already polls every few seconds.
    getUpdates: (offset) => call('getUpdates', { offset, timeout: 0, allowed_updates: ['message'] }),
    async sendMessage(chatId, html) {
      await call('sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } })
    },
  }
}
