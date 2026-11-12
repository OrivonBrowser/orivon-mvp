// What the client is handed to reach Ethereum, and nothing else it can reach. The three reads of `ETH_NET_0_1_READONLY` it needs,
// each at a block, so every read of one mount sees one state. There is no way to ask for an offchain lookup: a call that reverts
// with one is an answer like any revert, and `ChainError('offchain')` is how a name lookup says its resolver asked for one.

/**
 * unavailable: no node can be asked now. timeout: it took too long. limit: too wide or too many at once. invalid: refused as
 * malformed. badAnswer: the answer had the wrong shape. offchain: a name's resolver answered with an offchain lookup, which is not followed.
 */
export type ChainReason = 'unavailable' | 'timeout' | 'limit' | 'invalid' | 'badAnswer' | 'offchain'

export class ChainError extends Error {
  readonly reason: ChainReason

  constructor (reason: ChainReason, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'ChainError'
    this.reason = reason
  }
}

/** Exactly one: what the contract returned, or the data it reverted with. */
export type ChainCall = { readonly data: Uint8Array } | { readonly revert: Uint8Array }

export interface Web3Chain {
  /** The block a mount fixes, as the host chooses it (the newest the node calls safe, else the latest). */
  block: (options?: { readonly signal?: AbortSignal }) => Promise<number>
  /** A call at `block`, never following an offchain lookup. Rejects with a `ChainError`; any other rejection is read as `unavailable`. */
  call: (request: { readonly to: string, readonly data: Uint8Array, readonly block: number, readonly signal?: AbortSignal }) => Promise<ChainCall>
  /** The code at `address` at `block`: empty for an account that is not a contract. */
  getCode: (request: { readonly address: string, readonly block: number, readonly signal?: AbortSignal }) => Promise<Uint8Array>
}
