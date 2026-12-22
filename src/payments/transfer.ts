// What a transfer is to the browser, which builds and sends it: the fee a person reads, the network charge the planner keeps back, and the address
// it may go to. A transfer moves one asset to the payee and nothing between, so none of these is taken from whoever offered the leg. Pure.

import { decodeAddress } from '../wallet/btc/btc-address.js'
import { isPinnedContract } from '../wallet/eth/tokens.js'
import { parseAddress } from '../wallet/sign-payloads/eth-address.js'
import { BITCOIN_ASSET, ETHEREUM_CODE, NATIVE_SYMBOL } from './assets.js'
import type { DirectAsset } from './assets.js'
import { btcFeeOf, btcPricedRate, ethFeeOf, ETHER_TRANSFER_GAS, TOKEN_TRANSFER_GAS_ESTIMATE } from './fees.js'
import type { EthFees } from './fees.js'
import { gasReserve } from './gas-reserve.js'
import type { AssetRef, LegFee, NetworkCost } from './types.js'

export interface TransferCost {
  readonly fee: LegFee
  readonly network: NetworkCost
}

/** The coin a transfer of `asset` pays the network in. */
export const transferFeeAsset = (asset: DirectAsset): AssetRef =>
  asset.kind === 'bitcoin' ? BITCOIN_ASSET : { code: ETHEREUM_CODE, asset: asset.network === 'mainnet' ? NATIVE_SYMBOL : `${NATIVE_SYMBOL}@${asset.network}` }

/** A Bitcoin transfer at `rate` satoshis per virtual byte. */
export function bitcoinTransferCost (rate: number): TransferCost {
  return { fee: { asset: BITCOIN_ASSET, amount: btcFeeOf(rate) }, network: { kind: 'bitcoin', rate: btcPricedRate(rate) } }
}

/**
 * A transfer of Ether or of a token. The fee is what a plain transfer has; the network charge is the most gas the executor would sign for it: a payee that
 * is a contract can need more than an account does.
 */
export function ethereumTransferCost (asset: Exclude<DirectAsset, { readonly kind: 'bitcoin' }>, fees: EthFees): TransferCost {
  const gas = { kind: 'gas', asset: transferFeeAsset(asset) } as const
  const network: NetworkCost = asset.kind === 'ether'
    ? { ...gas, amount: gasReserve({ kind: 'ether-transfer', payee: 'account' }, fees), contractAmount: gasReserve({ kind: 'ether-transfer', payee: 'contract' }, fees) }
    : { ...gas, amount: gasReserve({ kind: 'token-transfer' }, fees) }
  return { fee: { asset: gas.asset, amount: ethFeeOf(asset.kind === 'ether' ? ETHER_TRANSFER_GAS : TOKEN_TRANSFER_GAS_ESTIMATE, fees) }, network }
}

export type TransferRefusalReason = 'destination' | 'lost-funds'

export type TransferTarget =
  | { readonly ok: true, readonly target: string }
  | { readonly ok: false, readonly reason: TransferRefusalReason, readonly words: string }

/** Where a transfer of `asset` to `destination` is signed to (the token's contract for a token), or why nothing sent there could come back. */
export function transferTarget (asset: DirectAsset, destination: string): TransferTarget {
  const refuse = (reason: TransferRefusalReason, words: string): TransferTarget => ({ ok: false, reason, words })
  if (asset.kind === 'bitcoin') return decodeAddress(destination) === null ? refuse('destination', 'not a Bitcoin address') : { ok: true, target: destination }
  const bytes = parseAddress(destination)
  if (bytes === null) return refuse('destination', 'not an Ethereum address')
  if (bytes.every((byte) => byte === 0)) return refuse('lost-funds', 'the zero address cannot give funds back')
  if (isPinnedContract(destination)) return refuse('lost-funds', 'a token contract cannot give funds back')
  return { ok: true, target: asset.kind === 'token' ? asset.token.contract : destination }
}
