/** What happened on WhatsApp, however it reached us (webhook or polling). */
export type WaEvent =
  /** `accountId`: which of our numbers received it. */
  | { kind: 'message'; from: string; waMessageId: string; body: string; timestamp: number; accountId?: number; mediaUrl?: string | null }
  /** Sent by a person outside this app: typed on the phone, or by an agent in the SendWia dashboard. */
  | { kind: 'own_message'; to: string; waMessageId: string; body: string; timestamp: number; accountId?: number }
  | {
      kind: 'status'
      waMessageId: string
      status: 'sent' | 'delivered' | 'read' | 'failed'
      error?: string
      /** Meta's error code, for failures. */
      errorCode?: number
    }
  /** The contact answered STOP and SendWia no longer delivers to them. */
  | { kind: 'opt_out'; phone: string }
