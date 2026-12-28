// What can go wrong when a piece of an EthStorage file is fetched from EthStorage's server and checked, as one error with a closed list of
// codes. A caller words the failure from the code; the facts are plain data and never carry a word the server wrote as the browser's own.

/**
 * off: EthStorage files are not turned on, so nothing was asked of any server.
 * mismatch: the server answered, and the bytes are not the ones Ethereum holds a hash for; none of them were used.
 * unavailable: the server did not answer, answered an error, answered something that is not a piece, or the check could not run.
 * tooLarge: a piece or an answer past what a piece can be, or a file past what a page may hold.
 * timeout: the server took too long.
 */
export const ETHSTORAGE_CODES = ['off', 'mismatch', 'unavailable', 'tooLarge', 'timeout'] as const

export type EthStorageCode = typeof ETHSTORAGE_CODES[number]

export class EthStorageError extends Error {
  readonly code: EthStorageCode
  readonly facts: Readonly<Record<string, unknown>>

  constructor (code: EthStorageCode, facts: Readonly<Record<string, unknown>> = {}, cause?: unknown) {
    const reason = typeof facts['reason'] === 'string' ? ` (${facts['reason']})` : ''
    super(`EthStorage: ${code}${reason}`, cause === undefined ? undefined : { cause })
    this.name = 'EthStorageError'
    this.code = code
    this.facts = facts
  }
}
