import { ImapFlow } from 'imapflow'
import type { MailServer } from './config'

/** Where reading stopped: the last UID seen in a given version (UIDVALIDITY) of the inbox. */
export type InboxPosition = { uid: number | null; uidValidity: string | null }

export interface EmailInbox {
  /** Raw new messages after `position`, oldest first, and the position to save. */
  fetchNew(position: InboxPosition, limit?: number): Promise<{ position: InboxPosition; raws: Buffer[] }>
}

/** `accessToken` is given for Google accounts, which sign in with XOAUTH2. */
export function createImapInbox(server: MailServer, accessToken?: () => Promise<string>): EmailInbox {
  return {
    async fetchNew(position, limit = 50) {
      const client = new ImapFlow({
        host: server.host,
        port: server.port,
        secure: server.secure,
        auth: accessToken ? { user: server.user, accessToken: await accessToken() } : { user: server.user, pass: server.pass },
        logger: false,
      })
      await client.connect()
      const lock = await client.getMailboxLock('INBOX')
      try {
        const box = client.mailbox
        if (!box) throw new Error('INBOX tidak bisa dibuka')
        const uidValidity = String(box.uidValidity)
        const latest = Math.max(0, Number(box.uidNext) - 1)
        // First run or the mailbox was rebuilt: start from now, never answer old mail.
        if (position.uid === null || position.uidValidity !== uidValidity) {
          return { position: { uid: latest, uidValidity }, raws: [] }
        }
        if (latest <= position.uid) return { position, raws: [] }

        const raws: Buffer[] = []
        let lastUid = position.uid
        const to = Math.min(latest, position.uid + limit)
        for await (const msg of client.fetch(`${position.uid + 1}:${to}`, { uid: true, source: true }, { uid: true })) {
          if (msg.uid <= position.uid) continue
          if (msg.source) raws.push(msg.source)
          lastUid = Math.max(lastUid, msg.uid)
        }
        return { position: { uid: Math.max(lastUid, to), uidValidity }, raws }
      } finally {
        lock.release()
        await client.logout().catch(() => {})
      }
    },
  }
}
