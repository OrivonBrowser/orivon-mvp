// What the person holds, for the planner: the Ether and the pinned tokens of the one address every payment is paid from, and the Bitcoin a payment
// can spend, each read as the payments principal on behalf of the paying site. Only an amount a node answered is a holding; a chain that could not
// be read is no holding, never zero.

import { BITCOIN_ASSET, ETHEREUM_CODE, ETHEREUM_NETWORKS, ethereumAsset, NATIVE_SYMBOL } from '../../payments/assets.js'
import type { EthereumNetwork } from '../../payments/assets.js'
import { untilAborted } from '../../payments/compose.js'
import { LATER_LEG_FEE_MARGIN_PERCENT } from '../../payments/fees.js'
import type { AssetRef, HeldAt, Holding, Reach } from '../../payments/types.js'
import { pinnedTokensOf } from '../../trust/payment-pins.js'
import { compatibleAccounts } from '../../wallet/triage.js'
import { accountName } from '../wallet/address-views.js'
import type { CryptoMoney } from '../wallet/crypto-money.js'
import type { CryptoClient } from '../wallet/crypto-client.js'
import { spendingPlaces } from '../wallet/paying-source.js'
import type { PayingSource, SpendingPlaces } from '../wallet/paying-source.js'
import type { WalletService } from '../wallet/wallet-service.js'
import type { EthPort } from './executors/ports.js'

/** What the address a payment is paid from holds, by symbol: `ETH` and each pinned token it could be read for. A symbol that could not be read is absent, never zero. */
export type PayingBalances = Readonly<Record<string, bigint>>

/** What a payment of a coin can spend, and the addresses it lies at, which the planner asks the coin's Crypto about again. */
export interface Spendable {
  readonly units: bigint
  readonly sources: readonly HeldAt[]
}

export interface HoldingsDeps {
  readonly testNetworks: () => boolean
  /**
   * The Bitcoin a payment can spend, as the coin's Crypto counts it: the coins of the receive address the wallet pays from, of its change address and of the addresses
   * the wallet took for the person's own receiving (a refund's), which is what a payment builds from. Bitcoin held for a payment is this and nothing
   * else, so a coin that the Crypto would not build from is not counted, whatever the popover shows. Undefined, or a failure, when it cannot be read.
   */
  readonly bitcoinSpendable: (origin: string) => Promise<Spendable | undefined>
  /**
   * What the one address every Ethereum executor pays from holds on `network`: its Ether and its pinned tokens. Ether and tokens held for a payment are this and nothing
   * else, since an executor pays from that address alone and checks its balance at its turn. Undefined, or a failure, when the address cannot be read or the wallet's
   * Ethereum reads are not on `network`: that is no holding, never zero.
   */
  readonly ethereumPaying: (origin: string, network: EthereumNetwork) => Promise<PayingBalances | undefined>
  /** Where the words of a read that gave no holding go, in constant words, so orivon://report can tell a holding not read from none held; left out, the console. */
  readonly log?: (message: string) => void
}

/** What `sources` hold of `asset` that a payment can spend, as the Crypto of the coin counts it now; undefined when it cannot be read, never zero. */
export async function unitsAt (money: Pick<CryptoMoney, 'holdings'>, sources: readonly HeldAt[], asset: string, signal: AbortSignal): Promise<bigint | undefined> {
  const answer = await untilAborted(money.holdings(sources, [asset]), signal).catch((): undefined => undefined)
  const held = answer?.ok === true ? answer.value.holdings.find((holding) => holding.asset === asset) : undefined
  return held === undefined ? undefined : held.spendable ?? held.units
}

/** What reading the paying address of the Ethereum payments takes: the chain the wallet's Ethereum reads answer on, the coin's Crypto and where the wallet pays the coin from. */
export interface PayingReads extends Pick<SpendableReads, 'source'> {
  readonly chainId: EthPort['chainId']
  readonly money: (code: string, signal: AbortSignal) => Pick<CryptoMoney, 'holdings'> | undefined
}

/**
 * What the address the wallet pays from holds on `network`, by the reads an executor makes at its turn: its Ether and each pinned token, side by side and each by itself. Undefined when the
 * wallet's Ethereum reads answer on another chain, since a payment on `network` would be refused for it at Pay. A symbol whose read failed is absent.
 */
export async function payingBalancesOf (reads: PayingReads, network: EthereumNetwork, signal: AbortSignal, log: (message: string) => void = warn): Promise<PayingBalances | undefined> {
  const { chainId } = ETHEREUM_NETWORKS[network]
  if (await reads.chainId(signal) !== chainId) {
    log(`[payments] the holdings on ${network} were not read: the wallet's Ethereum reads answer on another chain`)
    return undefined
  }
  const money = reads.money(ETHEREUM_CODE, signal)
  if (money === undefined) return undefined
  const source = await reads.source(ETHEREUM_CODE, signal)
  const symbols = [NATIVE_SYMBOL, ...pinnedTokensOf(chainId).map((token) => token.symbol)]
  const units = await Promise.all(symbols.map(async (symbol) => await unitsAt(money, [source], ethereumAsset(network, symbol).asset, signal)))
  const found = Object.fromEntries(symbols.flatMap((symbol, at) => units[at] === undefined ? [] : [[symbol, units[at]]]))
  if (units.includes(undefined)) log(`[payments] some balances of the paying address on ${network} could not be read`)
  return found
}

const warn = (message: string): void => { console.warn(message) }

/**
 * What a payment can spend of `asset` at `places`, by the count of its Crypto. A Crypto counts nothing when one address cannot be read, so the paying places are asked for beside the whole: a receiving
 * address no node answers for leaves what the paying places hold, a smaller sum, which is the safe direction.
 */
export async function spendableAt (money: Pick<CryptoMoney, 'holdings'>, places: SpendingPlaces, asset: string, signal: AbortSignal): Promise<Spendable | undefined> {
  const read = async (sources: readonly HeldAt[]): Promise<Spendable | undefined> => {
    const units = await unitsAt(money, sources, asset, signal)
    return units === undefined ? undefined : { units, sources }
  }
  const [every, paying] = await Promise.all([read(places.every), places.every.length === places.paying.length ? undefined : read(places.paying)])
  return every ?? paying
}

/** What reading the coin a payment can spend takes: the coin's Crypto, the one that spells its addresses, and where the wallet pays the coin from. */
export interface SpendableReads {
  readonly money: (code: string, signal: AbortSignal) => Pick<CryptoMoney, 'holdings' | 'payingKeys'> | undefined
  readonly speller: (code: string) => Pick<CryptoClient, 'addressFromKey'> | undefined
  readonly source: (code: string, signal: AbortSignal) => Promise<PayingSource>
}

/** What a payment can spend of `asset`, wherever the wallet pays the coin from; undefined while no Crypto of it is on or a place it is paid from cannot be named. */
export async function readSpendable (reads: SpendableReads, { code, asset }: AssetRef, signal: AbortSignal): Promise<Spendable | undefined> {
  const money = reads.money(code, signal)
  const speller = reads.speller(code)
  if (money === undefined || speller === undefined) return undefined
  const places = await spendingPlaces(await reads.source(code, signal), asset, money, speller)
  return places === null ? undefined : await spendableAt(money, places, asset, signal)
}

/**
 * The most units one payment can carry, as `money` answers `asked`, or undefined when it answers none. A payment made after others is priced at the margin a later leg is reserved at, which the Crypto
 * puts on the rate it reads. The memo is told by its size: a text of that many bytes stands for it.
 */
export async function mostOf (money: Pick<CryptoMoney, 'cost'>, asked: Reach): Promise<bigint | undefined> {
  const { asset, sources, rate, memoBytes, arriving } = asked
  const move = { kind: 'deposit', amount: '1', feeRate: String(rate), ...(memoBytes === undefined ? {} : { memo: 'x'.repeat(memoBytes) }) } as const
  const answer = await money.cost([move], sources, arriving === undefined ? undefined : { arriving, margin: Number(LATER_LEG_FEE_MARGIN_PERCENT) })
  if (!answer.ok || !answer.value.ok) {
    console.warn(`[payments] what a payment of ${asset.code} can carry was not answered`)
    return undefined
  }
  return answer.value.most
}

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
        if (spendable !== undefined) holdings.push({ asset: BITCOIN_ASSET, balance: spendable.units, sources: spendable.sources })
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
