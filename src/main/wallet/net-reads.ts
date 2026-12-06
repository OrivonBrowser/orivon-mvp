// The reads a Crypto makes while it prepares a request (the chain, a nonce, the fees, a funding transaction), made as the
// wallet's own caller on the call's behalf. Each is bound to a code that holds the read functions alone, so a function that
// moves coins (`broadcastTransaction`) is refused by the router before any provider is asked. `broadcast` is the one
// exception, bound to the full code and used only after the person confirmed a payment; the send of a series the person confirmed
// (`series`) is its twin, and its reads outlive the call that asked, so they are metered by the router alone and never counted in the
// site's reads here. The router meters a read made inside a page's call by nobody, so the wallet counts those per site here.
import { fail } from '../../broker/errors.js'
import type { EthNetCall } from '../../wallet/eth/eth-code.js'
import type { CallContext } from '../../standards/call-context.js'
import { originOf } from '../standards/builtin-providers/environment.js'
import type { InternalCallOptions, ProviderContext, ServedParties, StandardRouter } from '../standards/standard-router.js'
import { rootOf } from './asking-place.js'

export const WALLET_PRINCIPAL = 'internal:wallet'
export const ETH_READ_CODE = 'ETH_NET_0_1_READONLY'
export const BTC_READ_CODE = 'BTC_NET_0_1_READONLY'
/** The full Bitcoin network code, which a payment the wallet itself starts is sent through: its broadcast is the one function the read code lacks. */
export const BTC_NET_CODE = 'BTC_NET_0_1'
/** The full Ethereum network code, which the send of a series the person confirmed goes through. */
export const ETH_NET_CODE = 'ETH_NET_0_1'

/** Reads one site may cause in a window. A prepare makes at most six, and a build at most twenty-five. */
export const READS_PER_SITE = 120
export const READ_WINDOW_MS = 60_000
const MAX_SITES_COUNTED = 512

export interface NetReadDeps {
  readonly callInternal: StandardRouter['callInternal']
  readonly now: () => number
  /** Whether `origin` is an installed app the person routed through a tunnel: the nodes' reads of it would not leave by that route. */
  readonly routedApp: (origin: string) => boolean
}

/** One call to BTC_NET_0_1_READONLY: the function name and its arguments. */
export type BtcNetCall = (fn: string, args: readonly unknown[]) => Promise<unknown>

/** The reads and the send of a series the person confirmed, made while it runs after the call that asked has ended. */
export interface SeriesNet {
  /** One function of `ETH_NET_0_1_READONLY`. */
  readonly read: (fn: string, args: readonly unknown[], signal: AbortSignal) => Promise<unknown>
  /** Sends a signed transaction through the person's nodes and answers its hash. */
  readonly send: (raw: Uint8Array, signal: AbortSignal) => Promise<string>
}

export interface NetReads {
  /** The Ethereum reads for a call served by `context`, made for `parties` and counted against the site they serve. */
  eth: (context: ProviderContext, parties: ServedParties) => EthNetCall
  /** The raw bytes of a Bitcoin transaction by id, or null; made for `parties` and counted against the site they serve. */
  transaction: (context: ProviderContext, parties: ServedParties) => (txid: string) => Promise<Uint8Array | null>
  /** The Bitcoin reads (the fees, the coins of an address) for a payment the wallet builds, made for `parties` and counted against the site they serve. */
  btc: (context: ProviderContext, parties: ServedParties) => BtcNetCall
  /** Sends a signed Bitcoin transaction through the person's nodes and answers its id. Only a payment the person just confirmed is sent this way. */
  broadcast: (context: ProviderContext, parties: ServedParties) => (transaction: Uint8Array) => Promise<unknown>
  /** The reads and the send of a series the person confirmed, made on the site's behalf and by its route, for as long as `signal` says they are wanted. Never counted in the site's reads. */
  series: (parties: ServedParties) => SeriesNet
}

export function createNetReads (deps: NetReadDeps): NetReads {
  const counted = new Map<string, { start: number, count: number }>()

  function take (site: string): boolean {
    const now = deps.now()
    const seen = counted.get(site)
    if (seen === undefined || now - seen.start >= READ_WINDOW_MS) {
      if (counted.size >= MAX_SITES_COUNTED) {
        for (const [name, entry] of counted) if (now - entry.start >= READ_WINDOW_MS) counted.delete(name)
      }
      counted.set(site, { start: now, count: 1 })
      return true
    }
    seen.count += 1
    return seen.count <= READS_PER_SITE
  }

  /** Refuses a party that is an app the person routed through a tunnel: a node of the person's would read for it from this computer's own address. */
  function mustReachNodes (parties: ServedParties, site: string): void {
    for (const party of [parties.caller, site]) {
      const origin = originOf(party)
      if (origin !== undefined && deps.routedApp(origin)) {
        console.warn('[wallet] a read of the nodes was refused for an app the person routed through a tunnel')
        throw fail('unavailable', 'no provider can answer this call now')
      }
    }
  }

  /** Asks `callInternal` and, when the router refuses the read `unavailable`, which it words alike for every cause, says for the report which read it was. */
  async function asked (code: string, fn: string, args: readonly unknown[], options: InternalCallOptions): Promise<unknown> {
    try {
      return await deps.callInternal(WALLET_PRINCIPAL, code, fn, args, options)
    } catch (error) {
      if ((error as { readonly code?: unknown } | null)?.code === 'unavailable') console.warn(`[wallet] a read of ${code}.${fn} ended unavailable`)
      throw error
    }
  }

  async function read (code: string, fn: string, args: readonly unknown[], context: ProviderContext, parties: ServedParties): Promise<unknown> {
    if (context.signal.aborted) throw fail('closed', 'the call is no longer wanted')
    const site = rootOf(parties)
    // The node routes a read by the party it serves, so the read is made on behalf of the site and the tab that asked, and an app the person
    // routed through a tunnel is not answered.
    mustReachNodes(parties, site)
    if (!take(site)) throw fail('limit', 'too many reads for one site')
    const serves: CallContext = { caller: parties.caller, onBehalfOf: site, ...(parties.sender === undefined ? {} : { sender: parties.sender }), depth: context.depth, deadlineAt: context.deadlineAt }
    return await asked(code, fn, args, { parent: serves, signal: context.signal })
  }

  function seriesNet (parties: ServedParties): SeriesNet {
    const site = rootOf(parties)
    const options = (signal: AbortSignal): InternalCallOptions => ({ onBehalfOf: site, ...(parties.sender === undefined ? { background: true as const } : { sender: parties.sender }), signal })
    const ask = async (code: string, fn: string, args: readonly unknown[], signal: AbortSignal): Promise<unknown> => {
      if (signal.aborted) throw fail('closed', 'the series is no longer wanted')
      mustReachNodes(parties, site)
      return await asked(code, fn, args, options(signal))
    }
    return {
      read: async (fn, args, signal) => await ask(ETH_READ_CODE, fn, args, signal),
      send: async (raw, signal) => {
        const hash = await ask(ETH_NET_CODE, 'sendRawTransaction', [raw], signal)
        if (typeof hash !== 'string') {
          console.warn(`[wallet] a send of ${ETH_NET_CODE} was answered with no hash`)
          throw fail('unavailable', 'no provider can answer this call now')
        }
        return hash
      }
    }
  }

  return {
    eth: (context, parties) => async (fn, args) => await read(ETH_READ_CODE, fn, args, context, parties),
    transaction: (context, parties) => async (txid) => {
      const answer = await read(BTC_READ_CODE, 'getTransaction', [txid], context, parties)
      const raw = typeof answer === 'object' && answer !== null ? (answer as { raw?: unknown }).raw : undefined
      return raw instanceof Uint8Array ? raw : null
    },
    btc: (context, parties) => async (fn, args) => await read(BTC_READ_CODE, fn, args, context, parties),
    broadcast: (context, parties) => async (transaction) => await read(BTC_NET_CODE, 'broadcastTransaction', [transaction], context, parties),
    series: seriesNet
  }
}
