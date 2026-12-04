// What a read of one name asks of an Ethereum node, shared by every resolver that reads one: the options each request of a resolution carries, the request that pins
// every call of it to one block, a CCIP-Read request and the chain of causes an error wraps.

import { toHex } from 'viem'
import type { Address, Hex } from 'viem'
import type { Eip1193Provider, Eip1193Request } from './eth-net-selection.js'

export interface CcipRequestParameters {
  readonly data: Hex
  readonly sender: Address
  readonly urls: readonly string[]
}

/** Fetches one CCIP-Read answer, which a node follows for its caller; the resolver contract then checks it inside a proven call. */
export type CcipRequest = (parameters: CcipRequestParameters, signal: AbortSignal) => Promise<Hex>

/** What every request of one resolution through one node carries: when to stop waiting, and when it ends. */
export type CallOptions = Pick<Eip1193Request, 'signal' | 'deadlineAt' | 'ccipRead' | 'onLookup'>

export function causes (error: unknown): unknown[] {
  const chain: unknown[] = []
  for (let e: unknown = error; e !== undefined && e !== null && chain.length < 16; e = (e as { cause?: unknown }).cause) chain.push(e)
  return chain
}

/**
 * Every `eth_call` of one resolution runs at `block`. viem sends a CCIP-Read
 * callback at `latest` whatever block the first call named, so without this
 * a gateway's answer would be checked against different state from the
 * block the record claims.
 */
export function pinnedTo (provider: Eip1193Provider, block: bigint, signal: AbortSignal, call: Omit<CallOptions, 'signal'> = {}): Eip1193Provider {
  const tag = toHex(block)
  return {
    request: async ({ method, params }) => {
      signal.throwIfAborted()
      if (method !== 'eth_call' || !Array.isArray(params)) return await provider.request({ method, params, signal, ...call })
      return await provider.request({ method, params: [params[0], tag, ...params.slice(2)], signal, ...call })
    }
  }
}
