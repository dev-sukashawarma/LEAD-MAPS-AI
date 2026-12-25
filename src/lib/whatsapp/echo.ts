/** Ids of messages sent through the linked device; they are not WhatsApp's wamid that SendWia reports. */
export const LINKED_ID_PREFIX = 'qr:'

type Sent = { body: string; mediaUrl: string | null }

const text = (body: string) => body.replace(/^\[Foto\]\s*/, '').replace(/\s+/g, ' ').trim()

/**
 * SendWia reports everything the linked device sends as "typed on the phone", under another id. True when such a
 * report is about this message of ours, so it is not taken for the owner stepping in.
 */
export function isEchoOf(sent: Sent, reported: string): boolean {
  return Boolean(sent.mediaUrl) === reported.startsWith('[Foto]') && text(sent.body) === text(reported)
}
