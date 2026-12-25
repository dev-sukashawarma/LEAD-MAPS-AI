/** The linked device gave up before anything was sent: another route may safely take the message. */
export class NotSentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotSentError'
  }
}

/** The message left, but no answer came: it may have arrived, so it must not be sent again. */
export class UncertainSendError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UncertainSendError'
  }
}
