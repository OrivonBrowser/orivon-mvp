// The `price` function of ETH_PRICE_0_1 and BTC_PRICE_0_1, from Chainlink's USD feeds: one `call` of the feed's `latestRoundData()`, made through the person's Ethereum
// node as the call being answered was handed it (`context.use`), so the price is as well proven as that node's answers and that node's own route carries the read. Only
// dollars are answered; another currency is left to a provider that has one. This integration opens no connection: the Ethereum node sees the call as part of the one it
// serves, so its route, its limits and its failures are those of the party the price is read for.
import type { IntegrationCallContext, IntegrationImplementation } from '../../../contracts/index.js'
import { BTC_USD_FEED, ChainlinkError, ETH_USD_FEED, decodeLatestRoundData, encodeLatestRoundData, feedPrice } from './chainlink.js'
import type { UsdFeed } from './chainlink.js'
import { BTC_PRICE_CODE, ETHEREUM_CODE, ETH_PRICE_CODE } from './declaration.js'

export interface PricesRowOptions {
  readonly now?: () => number
}

/** The feed each price code reads. */
const FEEDS: Readonly<Record<string, UsdFeed>> = { [ETH_PRICE_CODE]: ETH_USD_FEED, [BTC_PRICE_CODE]: BTC_USD_FEED }

const unavailable = (why: string): Error => new Error(why)

/** The `price` function of the code `priceCode`. */
export function createPriceFunctions (priceCode: string, options: PricesRowOptions = {}): IntegrationImplementation {
  const now = options.now ?? Date.now
  const feed = FEEDS[priceCode]
  return {
    price: async (context: IntegrationCallContext, currency) => {
      if (feed === undefined || currency !== 'USD') throw unavailable('only dollars are answered')
      const reads = await context.use(ETHEREUM_CODE)
      if (reads === null) throw unavailable('no Ethereum node is set to answer')
      const call = reads['call']
      if (typeof call !== 'function') throw unavailable('the Ethereum node does not answer a call')
      const reply = await (call as (...given: unknown[]) => Promise<unknown>)({ to: feed.proxy, data: encodeLatestRoundData() }, 'latest', { ccipRead: false })
      const data = (reply as { readonly data?: unknown } | null)?.data
      if (!(data instanceof Uint8Array)) throw new ChainlinkError('malformed', 'the feed answered no data')
      return { ...feedPrice(decodeLatestRoundData(data), now()), sources: 1 }
    }
  }
}

/** Both price codes, each with the `price` function of its own feed. */
export const createPricesRows = (options: PricesRowOptions = {}): Readonly<Record<string, IntegrationImplementation>> =>
  ({ [ETH_PRICE_CODE]: createPriceFunctions(ETH_PRICE_CODE, options), [BTC_PRICE_CODE]: createPriceFunctions(BTC_PRICE_CODE, options) })
