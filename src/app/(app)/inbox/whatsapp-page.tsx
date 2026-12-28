'use client'

import { useCallback, useState } from 'react'
import { SidePanel } from '@/components/side-panel'
import type { WhatsappAccess } from '@/lib/sendwia/server-keys'
import { ChannelHeader, type ChannelPanel } from './channel-header'
import { ChatInbox } from './chat-inbox'
import { ChatgercepCard } from './chatgercep-card'
import { StartChatCard } from './start-chat-card'
import { WaAccountsCard } from './wa-accounts-card'

/** WhatsApp AI: the conversations, with linking numbers and starting chats in side panels. */
export function WhatsAppPage({ access }: { access: WhatsappAccess }) {
  const [panel, setPanel] = useState<ChannelPanel | null>(null)
  const close = useCallback(() => setPanel(null), [])

  return (
    <div className="space-y-4">
      <ChannelHeader channel="whatsapp" onOpen={access === 'closed' ? undefined : setPanel} />
      <ChatInbox channel="whatsapp" canStart={access !== 'closed'} />
      {/* Closed: only the old chats are left to read. */}
      {access !== 'closed' && (
        <>
          <SidePanel open={panel === 'account'} title="Nomor WhatsApp" onClose={close}>
            <div className="space-y-4">
              <WaAccountsCard managed={access === 'server'} />
              <ChatgercepCard />
            </div>
          </SidePanel>
          <SidePanel open={panel === 'start'} title="Mulai chat AI" onClose={close}>
            <StartChatCard channel="whatsapp" />
          </SidePanel>
        </>
      )}
    </div>
  )
}
