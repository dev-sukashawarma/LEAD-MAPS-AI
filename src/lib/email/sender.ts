import nodemailer, { type Transporter } from 'nodemailer'
import type { EmailConfig } from './config'

export type OutgoingEmail = {
  to: string
  subject: string
  text: string
  /** Message-ID of the email being answered, so it lands in the same thread. */
  inReplyTo?: string | null
  references?: string[]
}

export interface EmailSender {
  /** The From address, shown on the Email AI page. */
  readonly from: string
  send(email: OutgoingEmail): Promise<{ messageId: string }>
}

/** Subject of the email a List-Unsubscribe click sends back to us. */
export const UNSUBSCRIBE_SUBJECT = 'unsubscribe'

/** Plain-text email over SMTP; plain text reads as personal and lands in the inbox more often. */
export function createSmtpSender(config: EmailConfig, transport?: Transporter): EmailSender {
  const transporter =
    transport ??
    nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      // Google accounts: nodemailer refreshes the access token from the refresh token itself.
      auth: config.oauth
        ? { type: 'OAuth2', user: config.smtp.user, clientId: config.oauth.clientId, clientSecret: config.oauth.clientSecret, refreshToken: config.oauth.refreshToken }
        : { user: config.smtp.user, pass: config.smtp.pass },
    })
  const from = config.fromName ? { name: config.fromName, address: config.from } : config.from
  // A standard unsubscribe header: Gmail shows its own "Unsubscribe" link and trusts the mail more.
  // The request arrives as an email with this subject and is honoured as an opt-out.
  const list = { unsubscribe: { url: `mailto:${config.from}?subject=${UNSUBSCRIBE_SUBJECT}`, comment: 'Unsubscribe' } }

  return {
    from: config.from,
    async send(email) {
      const info = await transporter.sendMail({
        from,
        to: email.to,
        subject: email.subject,
        text: email.text,
        inReplyTo: email.inReplyTo ?? undefined,
        references: email.references?.length ? email.references : undefined,
        list,
      })
      return { messageId: info.messageId }
    },
  }
}
