// The one error a web3:// read ends with. It carries a code from a closed list, an HTTP-like status, and the facts a page words
// the failure from. Its message is for a log; the words a person reads come from `words.ts`.

/**
 * invalid-url: the address cannot be read as a web3:// address, or one of its parts cannot be sent.
 * unsupported-chain: the address or the name's record points at a chain other than Ethereum mainnet.
 * name-not-found: the name has no resolver, no web3:// record, or a zero address.
 * no-contract: the address holds no code.
 * reverted: a call the page needs reverted.
 * bad-answer: the node or the contract answered something that is not what the protocol says.
 * too-large: a bound in limits.ts was passed.
 * unsupported-encoding: the body names an encoding a browser does not undo.
 * chain-unavailable: Ethereum could not be asked.
 * ethstorage-off: the file is kept in EthStorage and EthStorage files are not turned on, so no server was asked.
 * ethstorage-unavailable: a piece of the file was not got: EthStorage's server gave no answer, an error, or was too slow, or (`reason` `checker`, `closed`
 *   or `busy`) this browser could not check the piece, or had too many waiting.
 * aborted: the read was cancelled.
 */
export const CODES = [
  'invalid-url', 'unsupported-chain', 'name-not-found', 'no-contract', 'reverted', 'bad-answer', 'too-large',
  'unsupported-encoding', 'chain-unavailable', 'ethstorage-off', 'ethstorage-unavailable', 'aborted'
] as const

export type Web3ErrorCode = typeof CODES[number]

export const STATUS: Readonly<Record<Web3ErrorCode, number>> = Object.freeze({
  'invalid-url': 400,
  'unsupported-chain': 400,
  'name-not-found': 404,
  'no-contract': 404,
  reverted: 502,
  'bad-answer': 502,
  'too-large': 413,
  'unsupported-encoding': 501,
  'chain-unavailable': 503,
  'ethstorage-off': 501,
  'ethstorage-unavailable': 503,
  aborted: 499
})

export class Web3Error extends Error {
  readonly code: Web3ErrorCode
  readonly status: number
  readonly facts: Readonly<Record<string, unknown>>

  constructor (code: Web3ErrorCode, facts: Readonly<Record<string, unknown>> = {}, cause?: unknown) {
    const reason = typeof facts['reason'] === 'string' ? ` (${facts['reason']})` : ''
    super(`web3://: ${code}${reason}`, cause === undefined ? undefined : { cause })
    this.name = 'Web3Error'
    this.code = code
    this.status = STATUS[code]
    this.facts = facts
  }
}
