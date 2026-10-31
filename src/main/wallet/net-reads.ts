// The reads a Crypto makes while it prepares a request (the chain, a nonce, the fees, a funding transaction), made as the
// wallet's own caller on the call's behalf. Each is bound to a code that holds the read functions alone, so a function that
// moves coins (`broadcastTransaction`) is refused by the router before any provider is asked. The router meters a read made
// inside a page's call by nobody, so the wallet counts them per site here.
import { fail } from '../../broker/errors.js'
import type { EthNetCall } from '../../wallet/eth/eth-crypto.js'
import type { ProviderContext, StandardRouter } from '../standards/standard-router.js'

export const WALLET_PRINCIPAL = 'internal:wallet'
export const ETH_READ_CODE = 'ETH_NET_0_1_READONLY'
export const BTC_READ_CODE = 'BTC_NET_0_1_READONLY'

/** Reads one site may cause in a window. A prepare makes at most five, and a build at most twenty-five. */
export const READS_PER_SITE = 120
export const READ_WINDOW_MS = 60_000
const MAX_SITES_COUNTED = 512

export interface NetReadDeps {
  readonly callInternal: StandardRouter['callInternal']
  readonly now: () => number
}

export interface NetReads {
  /** The Ethereum reads for a call served by `context`, counted against `site`. */
  eth: (context: ProviderContext, site: string) => EthNetCall
  /** The raw bytes of a Bitcoin transaction by id, or null; counted against `site`. */
  transaction: (context: ProviderContext, site: string) => (txid: string) => Promise<Uint8Array | null>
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

  async function read (code: string, fn: string, args: readonly unknown[], context: ProviderContext, site: string): Promise<unknown> {
    if (context.signal.aborted) throw fail('closed', 'the call is no longer wanted')
    if (!take(site)) throw fail('limit', 'too many reads for one site')
    return await deps.callInternal(WALLET_PRINCIPAL, code, fn, args, { parent: context, signal: context.signal })
  }

  return {
    eth: (context, site) => async (fn, args) => await read(ETH_READ_CODE, fn, args, context, site),
    transaction: (context, site) => async (txid) => {
      const answer = await read(BTC_READ_CODE, 'getTransaction', [txid], context, site)
      const raw = typeof answer === 'object' && answer !== null ? (answer as { raw?: unknown }).raw : undefined
      return raw instanceof Uint8Array ? raw : null
    }
  }
}
