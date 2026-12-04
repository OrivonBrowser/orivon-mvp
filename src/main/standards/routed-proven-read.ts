// A read of an `ETH_NET` network for the browser's own code (the wallet, the payments, an install, a signing sheet), made through the router as an internal call that asks for proof:
// the person's order of nodes answers, and the read learns whether the node that did said it proved the answer and at which block. A reader that rests on the proof asks `'only'`,
// so a node that cannot prove is passed over for it; one that shows the proof beside the answer asks `'with'`. It names no provider: the codes are the ones the standards define.
import { fail } from '../../broker/errors.js'
import type { ProvedAnswer } from '../../broker/use-contracts.js'
import type { StandardRouter } from './standard-router.js'
import { MAINNET_CHAIN_ID, SEPOLIA_CHAIN_ID } from '../../wallet/eth/tokens.js'

/** The `ETH_NET` networks the browser reads: mainnet and two test networks, which only the wallet and the payments read, and only while the person has test networks on. */
export type EthReadNetwork = 'mainnet' | 'sepolia' | 'hoodi'

const HOODI_CHAIN_ID = 560_048

/** The chain id of each network the browser reads, and the code (the read-only profile) a read of it goes through. */
export const ETH_READ_NETWORKS: Readonly<Record<EthReadNetwork, { readonly chainId: number, readonly code: string }>> = {
  mainnet: { chainId: MAINNET_CHAIN_ID, code: 'ETH_NET_0_1_READONLY' },
  sepolia: { chainId: SEPOLIA_CHAIN_ID, code: 'SEPOLIA_NET_0_1_READONLY' },
  hoodi: { chainId: HOODI_CHAIN_ID, code: 'HOODI_NET_0_1_READONLY' }
}

/** The network a chain id names, or undefined for a chain the browser reads no node of. */
export function ethReadNetworkOf (chainId: number): EthReadNetwork | undefined {
  return (Object.keys(ETH_READ_NETWORKS) as EthReadNetwork[]).find((network) => ETH_READ_NETWORKS[network].chainId === chainId)
}

/** What a read answered, and whether the provider that answered said it checked this very answer. */
export interface ProvenRead {
  readonly value: unknown
  readonly proven: boolean
  readonly block?: number
}

export interface ProvenReadOptions {
  /** The internal principal the read is made as. */
  readonly caller: string
  /** The party the read serves, when a site caused it: its route is the one used, as the provider picks it. */
  readonly onBehalfOf?: string
  readonly signal: AbortSignal
  readonly deadlineMs: number
  /** A test network, answered only while the person has test networks on; mainnet when absent. */
  readonly network?: EthReadNetwork
  /** `'with'` (the default) reads the proof beside an answer, unproven or not; `'only'` passes over a provider whose answer is not proven. */
  readonly proof?: 'with' | 'only'
  /** Ask exactly this provider, with no fallback: a reader that labels the node it asked. */
  readonly provider?: string
}

export type ProvenReader = (fn: string, args: readonly unknown[], options: ProvenReadOptions) => Promise<ProvenRead>

/** Whether what a call that asked for proof resolved to is the router's `ProvedAnswer`. */
const isProvedAnswer = (value: unknown): value is ProvedAnswer => typeof value === 'object' && value !== null && 'value' in value && typeof (value as { proven?: unknown }).proven === 'boolean'

/** A read for an internal caller that keeps what a plain call drops: whether the provider proved the answer. A write is not offered here, and a read of a function the code lacks is `unavailable`. */
export function createRoutedProvenRead (router: Pick<StandardRouter, 'callInternal'>): ProvenReader {
  return async (fn, args, options) => {
    const signal = AbortSignal.any([options.signal, AbortSignal.timeout(Math.max(1, options.deadlineMs))])
    const answer = await router.callInternal(options.caller, ETH_READ_NETWORKS[options.network ?? 'mainnet'].code, fn, args, {
      signal,
      proof: options.proof ?? 'with',
      ...(options.onBehalfOf === undefined ? {} : { onBehalfOf: options.onBehalfOf }),
      ...(options.provider === undefined ? {} : { provider: options.provider })
    })
    if (!isProvedAnswer(answer)) throw fail('unavailable', 'no provider can answer this call now')
    return { value: answer.value, proven: answer.proven, ...(answer.block === undefined ? {} : { block: answer.block }) }
  }
}
