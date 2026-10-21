'use client'

import { useCallback, useEffect, useState } from 'react'
import { SidePanel } from '@/components/side-panel'
import { ChannelHeader, type ChannelPanel } from '../inbox/channel-header'
import { ChatInbox } from '../inbox/chat-inbox'
import { StartChatCard } from '../inbox/start-chat-card'
import { EmailSetupCard } from './email-setup-card'

/** Email AI: the email conversations, with the mailbox and starting emails in side panels. */
export default function EmailAiPage() {
  const [panel, setPanel] = useState<ChannelPanel | null>(null)
  const close = useCallback(() => setPanel(null), [])

  // Back from "Login dengan Google": show the mailbox panel, which reads the result from the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.has('google') || params.has('google_error')) setPanel('account')
  }, [])

  return (
    <div className="space-y-4">
      <ChannelHeader channel="email" onOpen={setPanel} />
      <ChatInbox channel="email" />
      <SidePanel open={panel === 'account'} title="Akun email" onClose={close}>
        <EmailSetupCard />
      </SidePanel>
      <SidePanel open={panel === 'start'} title="Mulai email AI" onClose={close}>
        <StartChatCard channel="email" />
      </SidePanel>
    </div>
  )
}
