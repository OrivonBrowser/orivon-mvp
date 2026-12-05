// How the manager reaches the chain: one call at the newest block the node has verified, handed in by the caller, which owns the connection.
// `chainClient` lets code written against a viem client (the owner read, `owner.ts`) read through the same function, so every read of one
// judgement goes the same way and its provenance is the weakest of them.

import { createPublicClient, custom } from 'viem'
import type { Address, Hex, PublicClient } from 'viem'

/** What a read of the chain answered: the data, a revert, or an offchain lookup the node was told not to follow. */
export type ChainAnswer =
  | { readonly kind: 'data', readonly data: Hex }
  | { readonly kind: 'revert' }
  | { readonly kind: 'lookup' }

/** An answer with whether the node checked it and the block it was read at. A read that could not be made throws. */
export type ChainReply = ChainAnswer & { readonly proven: boolean, readonly block?: number }

export interface ChainCall {
  readonly to: Address
  readonly data: Hex
  /** The account the call is made as. */
  readonly from?: Address
}

/** One call at the newest block the node has verified. */
export type ChainRead = (call: ChainCall) => Promise<ChainReply>

/** An offchain lookup met by a read that has no way to follow one: the read could not be made, which is not a revert. */
export class ChainLookup extends Error {}

/** A viem client over `read`, and every reply it was given. A revert is an RPC revert with no data; a lookup throws `ChainLookup`. */
export function chainClient (read: ChainRead): { readonly client: PublicClient, readonly replies: ChainReply[] } {
  const replies: ChainReply[] = []
  const client = createPublicClient({
    transport: custom({
      async request ({ method, params }) {
        if (method !== 'eth_call') throw new Error(`a ${method} is not a read of one call`)
        const [call] = params as [{ to: Address, data: Hex, from?: Address }]
        const reply = await read({ to: call.to, data: call.data, ...(call.from === undefined ? {} : { from: call.from }) })
        replies.push(reply)
        if (reply.kind === 'lookup') throw new ChainLookup('the call needs an offchain lookup')
        if (reply.kind === 'revert') throw Object.assign(new Error('execution reverted'), { code: 3, data: '0x' })
        return reply.data
      }
    }, { retryCount: 0 })
  })
  return { client, replies }
}
