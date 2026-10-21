'use client'

import { ChatInbox } from './chat-inbox'
import { StartChatCard } from './start-chat-card'
import { WaLinkCard } from './wa-link-card'

/** WhatsApp AI: link a number, start AI chats with leads and follow the conversations. */
export default function WhatsAppAiPage() {
  return (
    <div className="space-y-6">
      <WaLinkCard />
      <StartChatCard channel="whatsapp" />
      <ChatInbox channel="whatsapp" />
    </div>
  )
}
