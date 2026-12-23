// What the person holds, for the planner: the Ether and the pinned tokens of the one address every payment is paid from, and the Bitcoin a payment
// can spend, each read as the payments principal on behalf of the paying site. Only an amount a node answered is a holding; a chain that could not
// be read is no holding, never zero.

import { BITCOIN_ASSET, ETHEREUM_NETWORKS, ethereumAsset, NATIVE_SYMBOL } from '../../payments/assets.js'
import type { EthereumNetwork } from '../../payments/assets.js'
import { heldCoinsOf } from '../../payments/network-fee.js'
import type { Holding } from '../../payments/types.js'
import { pinnedTokensOf } from '../../trust/payment-pins.js'
import { compatibleAccounts } from '../../wallet/triage.js'
import { accountName } from '../wallet/address-views.js'
import type { SpendableBitcoin } from '../wallet/bitcoin-own-coins.js'
import type { WalletService } from '../wallet/wallet-service.js'
import type { EthPort } from './executors/ports.js'

/** What the address a payment is paid from holds, by symbol: `ETH` and each pinned token it could be read for. A symbol that could not be read is absent, never zero. */
export type PayingBalances = Readonly<Record<string, bigint>>

export interface HoldingsDeps {
  readonly testNetworks: () => boolean
  /**
   * The confirmed satoshis a payment can spend: the coins of the receive address the wallet pays from, of its change address and of the addresses
   * the wallet took for the person's own receiving (a refund's), which is what a payment builds from. Bitcoin held for a payment is this and nothing
   * else, so a coin that the Crypto would not build from is not counted, whatever the popover shows, and the holding carries the coins so the planner can
   * price the inputs a payment takes. Undefined, or a failure, when it cannot be read.
   */
  readonly bitcoinSpendable: (origin: string) => Promise<SpendableBitcoin | undefined>
  /**
   * What the one address every Ethereum executor pays from holds on `network`: its Ether and its pinned tokens. Ether and tokens held for a payment are this and nothing
   * else, since an executor pays from that address alone and checks its balance at its turn. Undefined, or a failure, when the address cannot be read or the wallet's
   * Ethereum reads are not on `network`: that is no holding, never zero.
   */
  readonly ethereumPaying: (origin: string, network: EthereumNetwork) => Promise<PayingBalances | undefined>
  /** Where the words of a read that gave no holding go, in constant words, so orivon://report can tell a holding not read from none held; left out, the console. */
  readonly log?: (message: string) => void
}

/**
 * What the address `eth` pays from holds on `network`, by the reads an executor makes at its turn: its Ether and each pinned token, in one burst. Undefined when the
 * wallet's Ethereum reads answer on another chain, since a balance read then would be that chain's, and a payment on `network` would be refused for it at Pay.
 * A symbol whose read failed is absent.
 */
export async function payingBalancesOf (eth: Pick<EthPort, 'chainId' | 'address' | 'balance' | 'tokenBalance'>, origin: string, network: EthereumNetwork, signal: AbortSignal, log: (message: string) => void = warn): Promise<PayingBalances | undefined> {
  const { chainId } = ETHEREUM_NETWORKS[network]
  if (await eth.chainId(signal) !== chainId) {
    log(`[payments] the holdings on ${network} were not read: the wallet's Ethereum reads answer on another chain`)
    return undefined
  }
  const address = await eth.address({ origin, background: true }, signal)
  const found: Record<string, bigint> = {}
  let unread = 0
  const keep = (symbol: string) => (units: bigint): void => { found[symbol] = units }
  const missed = (): void => { unread += 1 }
  await Promise.all([
    eth.balance(address, signal).then(keep(NATIVE_SYMBOL), missed),
    ...pinnedTokensOf(chainId).map(async (token) => { await eth.tokenBalance(token.contract, address, signal).then(keep(token.symbol), missed) })
  ])
  if (unread > 0) log(`[payments] some balances of the paying address on ${network} could not be read`)
  return found
}

const warn = (message: string): void => { console.warn(message) }

const NETWORKS: readonly EthereumNetwork[] = ['mainnet', 'sepolia']

/** The holdings of the person for the site at `origin`: mainnet always, Sepolia while test networks are on. */
export function createHoldings (deps: HoldingsDeps): (origin: string) => Promise<readonly Holding[]> {
  return async (origin) => {
    const holdings: Holding[] = []
    for (const network of NETWORKS) {
      const { chainId, test } = ETHEREUM_NETWORKS[network]
      if (test && !deps.testNetworks()) continue
      const paying = await deps.ethereumPaying(origin, network).catch((): undefined => {
        (deps.log ?? warn)(`[payments] the paying address's holdings on ${network} could not be read`)
        return undefined
      })
      for (const symbol of [NATIVE_SYMBOL, ...pinnedTokensOf(chainId).map((token) => token.symbol)]) {
        const held = paying?.[symbol]
        if (held !== undefined) holdings.push({ asset: ethereumAsset(network, symbol), balance: held })
      }
      if (!test) {
        const spendable = await deps.bitcoinSpendable(origin).catch((): undefined => undefined)
        const coins = spendable === undefined ? undefined : heldCoinsOf(spendable.coins)
        // Coins the wallet's build cannot spend together (addresses of both kinds, or one of a kind it does not pay from) are not a holding a payment can use.
        const buildable = spendable !== undefined && (spendable.coins.length === 0 || coins !== undefined)
        if (spendable !== undefined && buildable) holdings.push({ asset: BITCOIN_ASSET, balance: spendable.units, ...(coins === undefined ? {} : { coins }) })
      }
    }
    return holdings.filter((holding) => holding.balance > 0n)
  }
}

/** The name of the Account that answers for `code` when the caller made no choice, which is the one a payment signs with: how the wallet's pages name it. Undefined when none can serve the code. */
export async function mainAccountName (service: Pick<WalletService, 'sources'>, code: string): Promise<string | undefined> {
  const offer = compatibleAccounts(await service.sources(), code)[0]?.offer
  return offer === undefined ? undefined : accountName(offer.summary)
}
