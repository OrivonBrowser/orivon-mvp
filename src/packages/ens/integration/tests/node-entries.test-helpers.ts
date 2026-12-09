// The light client as the entries of a selection the ENS resolver's tests read through, with or without following the offchain lookups of the names it reads.
// The follow is the one a light client does at its node (an `eth_call` told to follow
// is followed to the gateway its contract names, every call of it pinned to one block); the resolver itself never fetches a gateway.

import { createPublicClient, custom } from 'viem'
import type { CallParameters, Hex } from 'viem'
import { ResolutionError, HELIOS } from '../../../../protocols/resolution/records.js'
import { causes, pinnedTo } from '../../../../protocols/resolution/eth-call.js'
import type { CcipRequest } from '../../../../protocols/resolution/eth-call.js'
import type { Eip1193Provider, EthNetEntry, EthNetSelection } from '../../../../protocols/resolution/eth-net-selection.js'
import { EgressRefused } from '../../../../protocols/gateways/allowlisted-fetch.js'

/** A block number: a quantity of at most 64 bits, which no chain's blocks pass. */
export const HEX_BLOCK_NUMBER = /^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/i

/** How many offchain lookups one call may follow when its caller bounds none, and how long a call may take in all. */
export const MAX_CALL_LOOKUPS = 4
export const CALL_DEADLINE_MS = 30_000

/** The selector of `OffchainLookup(address,string[],bytes,bytes4,bytes)`. */
export const OFFCHAIN_LOOKUP = '0x556f1830'

/** The revert data in an error the light client or viem threw, if it is one. */
export function revertData (error: unknown): Hex | undefined {
  for (const cause of causes(error)) {
    const data = (cause as { data?: unknown } | null)?.data
    if (typeof data === 'string' && /^0x(?:[0-9a-f]{2})*$/i.test(data)) return data.toLowerCase() as Hex
  }
  return undefined
}

export interface FollowedCall {
  /** The transaction as a page or the resolver sent it, its fields already shape-checked. */
  readonly tx: Record<string, string>
  /** Every call of the lookup, the callbacks included, runs at this block. */
  readonly block: bigint
  readonly signal: AbortSignal
  /** Told before each lookup, which it may refuse by throwing; it returns what to call when the lookup ends. Without it the call is held to `MAX_CALL_LOOKUPS`. */
  readonly onLookup?: (urls: readonly string[]) => () => void
}

/** `eth_call`, following an offchain lookup the way viem does, every call of it pinned to one block (`pinnedTo`). */
export async function callFollowingLookups (provider: Eip1193Provider, ccipRequest: CcipRequest, call: FollowedCall): Promise<Hex> {
  const { tx, block, signal, onLookup } = call
  let lookups = 0
  const client = createPublicClient({
    transport: custom(pinnedTo(provider, block, signal), { retryCount: 0 }),
    ccipRead: {
      request: async (parameters) => {
        signal.throwIfAborted()
        if (onLookup === undefined && ++lookups > MAX_CALL_LOOKUPS) throw new EgressRefused(`more than ${String(MAX_CALL_LOOKUPS)} offchain lookups for one call`)
        const done = onLookup?.(parameters.urls)
        try {
          return await ccipRequest(parameters, signal)
        } finally {
          done?.()
        }
      }
    }
  })
  const calldata = tx['data'] ?? tx['input']
  // The transaction is already shape-checked (`eth-rpc-params.ts`); viem's own type would have it choose a fee scheme here.
  const parameters: Record<string, unknown> = {
    ...(tx['from'] !== undefined && { account: tx['from'] }),
    ...(tx['to'] !== undefined && { to: tx['to'] }),
    ...(calldata !== undefined && { data: calldata }),
    ...(tx['value'] !== undefined && { value: BigInt(tx['value']) }),
    ...(tx['gas'] !== undefined && { gas: BigInt(tx['gas']) }),
    ...(tx['gasPrice'] !== undefined && { gasPrice: BigInt(tx['gasPrice']) }),
    ...(tx['maxFeePerGas'] !== undefined && { maxFeePerGas: BigInt(tx['maxFeePerGas']) }),
    ...(tx['maxPriorityFeePerGas'] !== undefined && { maxPriorityFeePerGas: BigInt(tx['maxPriorityFeePerGas']) }),
    ...(tx['nonce'] !== undefined && { nonce: Number(BigInt(tx['nonce'])) }),
    blockNumber: block
  }
  const { data } = await client.call(parameters as unknown as CallParameters)
  return data ?? '0x'
}

/**
 * `provider` as a node that follows offchain lookups itself: an `eth_call` that tells it to (`ccipRead` true) is followed to the gateway its
 * contract names through `ccipRequest`, and answers what the last call answered; any other request, an `eth_call` told not to follow
 * included, goes to `provider` as it is, and a call that needs a lookup reverts with its data, as a node told not to follow answers.
 */
export function followingLookups (provider: Eip1193Provider, ccipRequest: CcipRequest): Eip1193Provider {
  return {
    request: async (request) => {
      if (request.method !== 'eth_call' || request.ccipRead !== true) return await provider.request(request)
      const params = Array.isArray(request.params) ? request.params as unknown[] : []
      const tag = params[1]
      if (typeof tag !== 'string' || !HEX_BLOCK_NUMBER.test(tag)) throw new ResolutionError('unavailable', 'a call that follows an offchain lookup names the block it is read at')
      const signal = request.signal ?? AbortSignal.timeout(CALL_DEADLINE_MS)
      try {
        return await callFollowingLookups(provider, ccipRequest, { tx: params[0] as Record<string, string>, block: BigInt(tag), signal, ...(request.onLookup !== undefined && { onLookup: request.onLookup }) })
      } catch (error) {
        // The caller reads a revert as a JSON-RPC server reports one; any other failure, a refused or failed lookup included, goes on as it is.
        const data = revertData(error)
        if (data === undefined || causes(error).some((e) => e instanceof ResolutionError || e instanceof EgressRefused)) throw error
        throw Object.assign(new Error('execution reverted'), { code: 3, data })
      }
    }
  }
}

/** The light client as an entry of the selection: it proves every answer, whichever provider is behind it. */
export function heliosEntry (provider: Eip1193Provider): EthNetEntry {
  return { id: HELIOS.id, name: HELIOS.provider, proven: HELIOS.proven, provider }
}

/** The selection of a browser whose only Ethereum node is the light client. */
export function heliosOnly (provider: Eip1193Provider): EthNetSelection {
  const entry = heliosEntry(provider)
  return () => [entry]
}

/** The light client as an entry that follows an offchain lookup itself, as many as a call's `onLookup` allows. */
export function lightClientEntry (provider: Eip1193Provider, ccipRequest: CcipRequest): EthNetEntry {
  return { ...heliosEntry(followingLookups(provider, ccipRequest)), followsOffchain: 'whole-call' }
}

/** The selection whose only node is the light client that follows the lookups of the names it reads. */
export function lightClientOnly (provider: Eip1193Provider, ccipRequest: CcipRequest): EthNetSelection {
  const entry = lightClientEntry(provider, ccipRequest)
  return () => [entry]
}
