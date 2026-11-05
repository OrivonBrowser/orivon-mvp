// What the browser checks of THORChain's answers, before a quote is shown and again before a deposit is built. The node is asked and
// never believed: the vault it lists must be one this build can pay, the router must be the one pinned for the chain, the fee must be
// in the asset asked for, and the memo it wrote must be the swap the browser would have written.

import { decodeAddress } from '../../wallet/btc/btc-address.js'
import type { BtcNetwork } from '../../wallet/btc/btc-address.js'
import { isPinnedRouter, pinnedRouter } from '../../wallet/eth/decoders/thorchain-router.js'
import { isPinnedContract, MAINNET_CHAIN_ID } from '../../wallet/eth/tokens.js'
import { parseAddress } from '../../wallet/sign-payloads/eth-address.js'
import type { InboundAddress, SwapQuote } from '../clients/thornode.js'
import { MIN_OPERATORS } from '../clients/thornode-quorum.js'
import type { AgreedVault } from '../clients/thornode-quorum.js'
import type { ThorAsset } from './thorchain-assets.js'
import { memoMismatch } from './thorchain-memo.js'

/** A refusal says whether it is because the operators do not agree, which is not the same as a chain that is paused or a vault that cannot be used. */
export type VaultRead = { readonly vault: AgreedVault & { readonly address: string } } | { readonly refusal: string, readonly disagreement?: true }

const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** Whether at least two operators, each counted once, named this chain's vault. */
const namedByEnough = (vault: AgreedVault): boolean => new Set(vault.agreedBy).size >= MIN_OPERATORS

/**
 * The vault of the chain `asset` is deposited on, or why there is none this build pays: fewer than two independent operators name it (one that
 * differs from another, or is alone, is no vault), the chain is halted or paused, or the vault or router is not one it can use.
 */
export function vaultFor (list: readonly AgreedVault[], asset: ThorAsset, network: BtcNetwork): VaultRead {
  const vault = list.find((entry) => entry.chain === asset.chain)
  if (vault === undefined) return { refusal: 'THORChain lists no vault for this chain' }
  if (!namedByEnough(vault)) return { refusal: 'THORChain\'s operators do not agree on the vault for this chain', disagreement: true }
  if (vault.halted || vault.globalTradingPaused || vault.chainTradingPaused) return { refusal: 'THORChain has paused trading on this chain' }
  const address = vault.address
  if (address === null) return { refusal: 'THORChain lists no vault address for this chain' }
  if (asset.chain === 'BTC') {
    const decoded = decodeAddress(address)
    if (decoded === null || decoded.network !== network || decoded.legacy) return { refusal: 'THORChain listed a vault that is not a Bitcoin address of this network' }
  } else {
    const bytes = parseAddress(address)
    if (bytes === null || bytes.every((byte) => byte === 0) || isPinnedContract(address)) return { refusal: 'THORChain listed a vault that is not an Ethereum address' }
    if (vault.router === null || !isPinnedRouter(MAINNET_CHAIN_ID, vault.router)) return { refusal: 'THORChain named a router that is not the one the browser trusts' }
  }
  return { vault: { ...vault, address } }
}

/** The vault of the chain a swap is deposited on, and the refusal if either chain of the pair is paused: a payout on a halted chain is held back. */
export function vaultsFor (list: readonly AgreedVault[], pair: { readonly from: ThorAsset, readonly to: ThorAsset }, network: BtcNetwork): VaultRead {
  const out = vaultFor(list, pair.to, network)
  const into = vaultFor(list, pair.from, network)
  return 'refusal' in into ? into : 'refusal' in out ? out : into
}

/** The deposit a leg signed and has not sent: the vault it pays, the router for Ethereum, and the chain the swap pays out on. */
export interface HeldDeposit {
  readonly chain: 'BTC' | 'ETH'
  readonly vault: string
  readonly router?: string
  readonly payoutChain: 'BTC' | 'ETH'
}

/**
 * Whether a deposit signed and not yet sent may still go. `stop` says why it must not: the vault or router it pays is not the one the operators
 * name now (a retired vault loses the funds), a chain of the swap is paused, or a chain is no longer listed. `wait` is for fewer than two operators
 * naming the vault, which says nothing of the vault the deposit pays: a read to ask again. A pause stops it however many operators report it.
 */
export function heldDepositDoubt (list: readonly AgreedVault[], held: HeldDeposit): { readonly stop: string } | { readonly wait: true } | undefined {
  const deposit = list.find((entry) => entry.chain === held.chain)
  const payout = list.find((entry) => entry.chain === held.payoutChain)
  if (deposit === undefined || payout === undefined) return { stop: 'THORChain no longer lists the vault the deposit pays' }
  if ([deposit, payout].some((entry) => entry.halted || entry.globalTradingPaused || entry.chainTradingPaused)) return { stop: 'THORChain has paused trading on this chain' }
  if (!namedByEnough(deposit) || !namedByEnough(payout) || deposit.address === null) return { wait: true }
  const same = held.chain === 'ETH' ? sameAddress : (a: string, b: string): boolean => a === b
  if (!same(deposit.address, held.vault)) return { stop: 'THORChain no longer lists the vault the deposit pays' }
  if (held.router !== undefined && (deposit.router === null || !sameAddress(deposit.router, held.router))) return { stop: 'THORChain no longer names the router the deposit pays' }
  return undefined
}

/** The least THORChain takes in: below its dust threshold a deposit is ignored and lost, below its recommended minimum it is refunded less fees, if at all. */
export function minimumIn (quote: SwapQuote, vault: InboundAddress): bigint {
  return [quote.dustThreshold, quote.recommendedMinAmountIn, vault.dustThreshold].reduce<bigint>((most, value) => value !== null && value > most ? value : most, 0n)
}

export interface QuoteAsk {
  readonly from: ThorAsset
  readonly to: ThorAsset
  /** THORChain units of `from`. */
  readonly amount: bigint
  /** Present for the final quote, which carries the memo to compare. */
  readonly destination?: string
  readonly now: number
}

/** Why a quote cannot be used for the swap asked, or undefined. */
export function quoteRefusal (quote: SwapQuote, ask: QuoteAsk, vault: InboundAddress): string | undefined {
  if (quote.fees.asset !== ask.to.notation) return 'the node priced the fee in another asset'
  if (quote.expectedAmountOut <= 0n) return 'the node quoted nothing to pay out'
  if (quote.expiresAt <= ask.now) return 'the quote has lapsed'
  if (ask.amount < minimumIn(quote, vault)) return 'the amount is below what THORChain takes in'
  if (quote.inboundAddress !== null && vault.address !== null && !sameAddress(quote.inboundAddress, vault.address)) return 'the quote names another vault than the vaults list'
  if (ask.from.chain === 'ETH' && quote.router !== null && !isPinnedRouter(MAINNET_CHAIN_ID, quote.router)) return 'the quote names a router that is not the one the browser trusts'
  if (ask.destination !== undefined) {
    if (quote.memo === null) return 'the node wrote no memo'
    return memoMismatch(quote.memo, ask.to, ask.destination)
  }
  return undefined
}

/** Why `destination` is not somewhere the payout of `to` can safely go, or undefined: an address of the chain it pays out on, and one that could give the funds back. */
export function destinationRefusal (to: ThorAsset, destination: string, network: BtcNetwork): string | undefined {
  if (to.chain === 'BTC') {
    const decoded = decodeAddress(destination)
    return decoded === null || decoded.network !== network || decoded.legacy ? 'not a Bitcoin address of this network' : undefined
  }
  const bytes = parseAddress(destination)
  if (bytes === null) return 'not an Ethereum address'
  return bytes.every((byte) => byte === 0) || isPinnedContract(destination) ? 'funds sent there could not be taken back' : undefined
}

/**
 * Why the Ether of a payout cannot go to an address whose code is `code`, or undefined. The router sends Ether with a 2300-gas stipend; a
 * contract that needs more refuses it, and the router then hands the Ether back to the vault and still writes the payout.
 */
export const contractRefusal = (to: ThorAsset, code: Uint8Array): string | undefined =>
  to.kind === 'ether' && code.length > 0 ? 'THORChain pays Ether to a contract with a 2300-gas stipend and keeps what the contract cannot take' : undefined

/** The router the browser deposits to on Ethereum. */
export const ethereumRouter = (): string => pinnedRouter(MAINNET_CHAIN_ID)?.contract ?? ''
