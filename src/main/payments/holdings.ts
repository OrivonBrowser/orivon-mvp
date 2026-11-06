// What the person holds, for the planner: the one balance reader of the process asked as the payments principal on behalf of the paying
// site, with the pinned tokens' balances in the same burst. The reader's cache and single flight are shared with the wallet popover, so a
// popover read and a payment read within the cache time are one burst. Only an amount a node answered is a holding; a chain that could
// not be read is no holding, never zero.

import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import { BITCOIN_ASSET, ETHEREUM_NETWORKS, ethereumAsset, NATIVE_SYMBOL } from '../../payments/assets.js'
import { heldCoinsOf } from '../../payments/network-fee.js'
import type { Holding } from '../../payments/types.js'
import type { TriageState } from '../../wallet/address-groups.js'
import { pinnedTokensOf } from '../../wallet/eth/tokens.js'
import { compatibleAccounts } from '../../wallet/triage.js'
import { accountName } from '../wallet/address-views.js'
import type { SpendableBitcoin } from '../wallet/bitcoin-own-coins.js'
import { createDeriver } from '../wallet/wallet-addresses.js'
import type { WalletService } from '../wallet/wallet-service.js'
import { refOf } from '../wallet/wallet-summary.js'

import type { BalanceQuery, WalletBalances, WalletNetwork } from '../wallet/balances.js'

/** The Account whose addresses are read, and how they are spelled. */
export interface HoldingsAccount {
  readonly accountKey: string
  readonly derive: BalanceQuery['derive']
}

export interface HoldingsDeps {
  readonly balances: () => Pick<WalletBalances, 'read' | 'peekTokens'> | undefined
  /** The Account the popover shows first; absent while the wallet has not started or has none. */
  readonly account: () => Promise<HoldingsAccount | undefined>
  readonly triage: () => TriageState
  readonly testNetworks: () => boolean
  /**
   * The confirmed satoshis a payment can spend: the coins of the receive address the wallet pays from, of its change address and of the addresses
   * the wallet took for the person's own receiving (a refund's), which is what a payment builds from. Bitcoin held for a payment is this and nothing
   * else, so a coin that the Crypto would not build from is not counted, whatever the balance reader shows, and the holding carries the coins so the planner can
   * price the inputs a payment takes. Undefined, or a failure, when it cannot be read. Left out, the balance reader's Bitcoin is held, as one coin.
   */
  readonly bitcoinSpendable?: (origin: string) => Promise<SpendableBitcoin | undefined>
}

const NETWORKS: readonly (keyof typeof ETHEREUM_NETWORKS & WalletNetwork)[] = ['mainnet', 'sepolia']

/** The holdings of the person for the site at `origin`: mainnet always, Sepolia while test networks are on. */
export function createHoldings (deps: HoldingsDeps): (origin: string) => Promise<readonly Holding[]> {
  return async (origin) => {
    const balances = deps.balances()
    const account = await deps.account()
    if (balances === undefined || account === undefined) return []
    const holdings: Holding[] = []
    for (const network of NETWORKS) {
      const { chainId, test } = ETHEREUM_NETWORKS[network]
      if (test && !deps.testNetworks()) continue
      // The spendable reader answers for Bitcoin, so the balance reader's burst over every address of the person's own would be sent and thrown away.
      const chains: Pick<BalanceQuery, 'chains'> = deps.bitcoinSpendable === undefined ? {} : { chains: ['ethereum'] }
      const query: BalanceQuery = { principal: PAYMENTS_PRINCIPAL, onBehalfOf: origin, accountKey: account.accountKey, network, tokens: true, ...chains, triage: deps.triage(), derive: account.derive }
      const snapshot = await balances.read(query)
      if (snapshot.ethereum.state === 'ready') holdings.push({ asset: ethereumAsset(network, NATIVE_SYMBOL), balance: snapshot.ethereum.units })
      const tokens = balances.peekTokens(query)
      for (const token of pinnedTokensOf(chainId)) {
        const held = tokens[token.symbol]
        if (held?.state === 'ready') holdings.push({ asset: ethereumAsset(network, token.symbol), balance: held.units })
      }
      if (!test) {
        const spendable = deps.bitcoinSpendable === undefined ? (snapshot.bitcoin.state === 'ready' ? { units: snapshot.bitcoin.units, coins: [] } : undefined) : await deps.bitcoinSpendable(origin).catch((): undefined => undefined)
        const coins = spendable === undefined ? undefined : heldCoinsOf(spendable.coins)
        // Coins the wallet's build cannot spend together (addresses of both kinds, or one of a kind it does not pay from) are not a holding a payment can use.
        const buildable = spendable !== undefined && (spendable.coins.length === 0 || coins !== undefined)
        if (spendable !== undefined && buildable) holdings.push({ asset: BITCOIN_ASSET, balance: spendable.units, ...(coins === undefined ? {} : { coins }) })
      }
    }
    return holdings.filter((holding) => holding.balance > 0n)
  }
}

/** The Account the wallet popover shows first, as the balance reader asks for it: the first that serves Ethereum, else Bitcoin. */
export async function firstHoldingsAccount (service: Pick<WalletService, 'sources' | 'accountOf'>): Promise<HoldingsAccount | undefined> {
  const sources = await service.sources()
  for (const code of ['ETH_0_1', 'BTC_0_1']) {
    const offer = compatibleAccounts(sources, code)[0]?.offer
    if (offer === undefined) continue
    const ref = { entryId: offer.entryId, accountId: offer.summary.id }
    const provider = service.accountOf(ref.entryId)
    if (provider !== undefined) return { accountKey: refOf(ref), derive: createDeriver(sources, ref, provider) }
  }
  return undefined
}

/** The name of the Account that answers for `code` when the caller made no choice, which is the one a payment signs with: how the wallet's pages name it. Undefined when none can serve the code. */
export async function mainAccountName (service: Pick<WalletService, 'sources'>, code: string): Promise<string | undefined> {
  const offer = compatibleAccounts(await service.sources(), code)[0]?.offer
  return offer === undefined ? undefined : accountName(offer.summary)
}
