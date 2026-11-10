// The Swarm node's wallet as the browser reads it from Gnosis Chain: its xDAI and its xBZZ, by two JSON-RPC requests answered through the
// browser's own light client. Pure around one function, `ask`, that turns a request's text into the response's text.
import { answerRpc, GNOSIS_NET_CODE } from '../../protocols/swarm-node/chain-mapper.js'
import { XBZZ_TOKEN_ADDRESS, balanceOfCall } from '../../protocols/swarm-node/postage.js'
import type { StandardRouter } from '../standards/standard-router.js'
import { NODE_CHAIN_PRINCIPAL, failureOf } from './node-chain-answerer.js'

export interface WalletBalances {
  /** xDAI in wei. */
  readonly xdai: bigint
  /** xBZZ in PLUR. */
  readonly xbzz: bigint
}

export type Ask = (body: string) => Promise<string>

/** A request to a server on this computer: the node's API, or a test build's chain. The caller bounds each with a signal. */
export type LoopbackFetch = (url: string, init?: { readonly method?: string, readonly body?: string, readonly signal?: AbortSignal }) => Promise<Response>

/** How long the router has for one of the two reads; the controller gives up sooner. */
const READ_TIMEOUT_MS = 20_000

/** The browser's own read of Gnosis Chain, as the browser and not as a site: JSON-RPC text in, a call of `GNOSIS_NET_0_1` through the standards' router, JSON-RPC text out. */
export function throughRouter (router: () => Pick<StandardRouter, 'callInternal'> | undefined): Ask {
  return async (body) => await answerRpc(body, async (fn, args) => {
    const held = router()
    if (held === undefined) return { ok: false, failure: 'unavailable' }
    try {
      const value = await held.callInternal(NODE_CHAIN_PRINCIPAL, GNOSIS_NET_CODE, fn, args, { signal: AbortSignal.timeout(READ_TIMEOUT_MS), background: true })
      return { ok: true, value }
    } catch (error) {
      return { ok: false, failure: failureOf(error) }
    }
  })
}

/** A test build's chain: the request posted to a loopback server of the suite's, whose answer is the response. */
export function throughServer (fetch: LoopbackFetch, origin: string): Ask {
  return async (body) => await (await fetch(origin, { method: 'POST', body, signal: AbortSignal.timeout(READ_TIMEOUT_MS) })).text()
}

const QUANTITY = /^0x[0-9a-f]{1,64}$/i

async function quantityOf (ask: Ask, id: number, method: string, params: readonly unknown[]): Promise<bigint> {
  const answer: unknown = JSON.parse(await ask(JSON.stringify({ jsonrpc: '2.0', id, method, params })))
  const result = typeof answer === 'object' && answer !== null ? (answer as { result?: unknown }).result : undefined
  if (typeof result !== 'string' || !QUANTITY.test(result)) throw new Error('the chain did not answer with a quantity')
  return BigInt(result)
}

/** Both balances of `address`, or a rejection when the light client has no answer for either. */
export async function readBalances (ask: Ask, address: string): Promise<WalletBalances> {
  const [xdai, xbzz] = await Promise.all([
    quantityOf(ask, 1, 'eth_getBalance', [address, 'latest']),
    quantityOf(ask, 2, 'eth_call', [{ to: XBZZ_TOKEN_ADDRESS, data: `0x${Buffer.from(balanceOfCall(address)).toString('hex')}` }, 'latest'])
  ])
  return { xdai, xbzz }
}
