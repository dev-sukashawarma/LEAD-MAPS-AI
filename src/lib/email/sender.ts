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
      })
      return { messageId: info.messageId }
    },
  }
}
