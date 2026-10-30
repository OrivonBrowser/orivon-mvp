// ETH_PRICE_0_1 and BTC_PRICE_0_1 answered from Chainlink's USD feeds, read through the Ethereum node the person has: one `call` of the
// feed's `latestRoundData()` made as a nested call of ETH_NET_0_1_READONLY, so the price is as well proven as that node's answers and the
// node's own route carries the read. Only dollars are answered; another currency is left to a provider that has one. This node opens no
// connection, and a site on a tunnel of its own, or an app the person routed through one, is answered only where the nested read would
// leave by that route too.

import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { CallContext } from '../../standards/call-context.js'
import { BTC_USD_FEED, ChainlinkError, ETH_USD_FEED, decodeLatestRoundData, encodeLatestRoundData, feedPrice } from '../../wallet/eth/chainlink.js'
import type { UsdFeed } from '../../wallet/eth/chainlink.js'
import type { TunnelKind } from '../route/route-state.js'
import { originOf, servedBy } from '../standards/builtin-providers/environment.js'
import type { BuiltinEnvironment } from '../standards/builtin-providers/environment.js'
import type { CodeProvider, StandardRouter } from '../standards/standard-router.js'

export const PRICE_PROVIDER_ID = 'builtin-chainlink-prices'

/** The feed each price code reads. */
const FEEDS: Readonly<Record<string, UsdFeed>> = { ETH_PRICE_0_1: ETH_USD_FEED, BTC_PRICE_0_1: BTC_USD_FEED }
/** The code the nested read is made through: the person's Ethereum node, in its read group. */
const READ_CODE = 'ETH_NET_0_1_READONLY'

export interface PriceNodeDeps extends BuiltinEnvironment {
  /** The browser's own door of the standards router (`StandardRouter.callInternal`): the only way this node reaches Ethereum. */
  readonly callInternal: StandardRouter['callInternal']
  /** The tunnel the website at `origin` has of its own, if it has one. */
  readonly siteTunnel: (origin: string) => TunnelKind | undefined
  /** Whether the nodes may serve a website on `tunnel` (`nodesMayServeTunnelSites`). */
  readonly mayServeTunnelSite: (tunnel: TunnelKind) => boolean
  /** Told whether each call was answered or could not be, for the row's health. */
  readonly report?: { readonly answered: () => void, readonly failed: () => void }
}

const unavailable = (): Error => fail('unavailable', 'no provider can answer this call now')

/** What a failed read of the feed is told to the router: a deadline and a limit stay what they are, anything else is a source that could not answer. */
function codeOf (error: unknown): 'timeout' | 'limit' | 'unavailable' {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return code === 'timeout' || code === 'limit' ? code : 'unavailable'
}

export function createPriceProvider (deps: PriceNodeDeps): CodeProvider {
  /** A call serving a website on a tunnel of its own, or an app routed through one, may not be answered when the nested read would not leave by that route. */
  function mayServe (party: Principal): void {
    const origin = originOf(party)
    if (origin === undefined) return
    if (deps.routedApp(origin)) throw unavailable()
    const tunnel = deps.siteTunnel(origin)
    if (tunnel !== undefined && !deps.mayServeTunnelSite(tunnel)) throw unavailable()
  }

  async function priceOf (feed: UsdFeed, parties: { readonly caller: Principal, readonly onBehalfOf?: string }, signal: AbortSignal, context: { readonly depth: number, readonly deadlineAt: number }): Promise<unknown> {
    // The nested read serves whoever the chain began with, so the Ethereum node sees the load it is part of and meters it as that load's.
    const serves: CallContext = { caller: parties.caller, onBehalfOf: parties.onBehalfOf ?? parties.caller, depth: context.depth, deadlineAt: context.deadlineAt }
    const transaction = { to: feed.proxy, data: encodeLatestRoundData() }
    const reply = await deps.callInternal('internal:browser', READ_CODE, 'call', [transaction, 'latest', { ccipRead: false }], { parent: serves, signal })
    const data = (reply as { readonly data?: unknown } | null)?.data
    if (!(data instanceof Uint8Array)) throw new ChainlinkError('malformed', 'the feed answered no data')
    return { ...feedPrice(decodeLatestRoundData(data), deps.now()), sources: 1 }
  }

  return {
    id: PRICE_PROVIDER_ID,
    name: 'Chainlink prices',
    where: 'through your Ethereum node',
    codes: Object.keys(FEEDS),
    async call (code, fn, args, context) {
      const feed = Object.hasOwn(FEEDS, code) ? FEEDS[code] : undefined
      if (feed === undefined || fn !== 'price' || args[0] !== 'USD') throw unavailable()
      const parties = servedBy(deps, context)
      mayServe(parties.caller)
      if (parties.onBehalfOf !== undefined) mayServe(parties.onBehalfOf)
      try {
        const answer = await priceOf(feed, parties, context.signal, context)
        deps.report?.answered()
        return answer
      } catch (error) {
        if (context.signal.aborted) throw error
        const kind = codeOf(error)
        if (kind !== 'limit') deps.report?.failed()
        throw fail(kind, kind === 'timeout' ? 'the call took too long' : kind === 'limit' ? 'too many calls' : 'no provider can answer this call now')
      }
    }
  }
}
