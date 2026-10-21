import type { EmailConfig } from './config'
import { googleAccessToken } from './google'
import { createImapInbox, type EmailInbox } from './inbox'
import { createSmtpSender, type EmailSender } from './sender'

/** SMTP sender and IMAP reader for a mailbox, signing in with a password or with Google. */
export function createEmailClients(config: EmailConfig): { sender: EmailSender; inbox: EmailInbox } {
  const oauth = config.oauth
  return {
    sender: createSmtpSender(config),
    inbox: createImapInbox(config.imap, oauth ? () => googleAccessToken(oauth, oauth.refreshToken) : undefined),
  }
}
