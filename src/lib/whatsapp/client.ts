export type SendOptions = {
  /** Repeating a send with the same key never delivers it twice. */
  idempotencyKey?: string
}

/** Sends WhatsApp messages. `from` picks which of our numbers sends; empty means the first connected one. */
export interface WhatsAppClient {
  /** A template approved by Meta: the only thing allowed outside the 24-hour window. */
  sendTemplate(
    to: string,
    template: { id: number; params: string[] },
    from?: number | null,
    options?: SendOptions,
  ): Promise<{ messageId: string }>
  /** Free text, only within 24 hours of the lead's last message. */
  sendText(to: string, body: string, from?: number | null, options?: SendOptions): Promise<{ messageId: string }>
  /** An uploaded photo (/api/media/uploads/...) or a public image URL; same 24-hour rule. */
  sendImage(to: string, image: string, caption?: string, from?: number | null, options?: SendOptions): Promise<{ messageId: string }>
}
