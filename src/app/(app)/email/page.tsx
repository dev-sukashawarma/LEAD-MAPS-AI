'use client'

import { ChatInbox } from '../inbox/chat-inbox'
import { StartChatCard } from '../inbox/start-chat-card'
import { EmailSetupCard } from './email-setup-card'

/** Email AI: the AI emails leads that have an address and answers their replies. */
export default function EmailAiPage() {
  return (
    <div className="space-y-6">
      <EmailSetupCard />
      <StartChatCard channel="email" />
      <ChatInbox channel="email" />
    </div>
  )
}
