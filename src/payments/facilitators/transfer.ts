// What a transfer is to the browser, which builds and sends it: the fee a person reads, the network charge the planner keeps back, and the address
// it may go to. A transfer moves one asset to the payee and nothing between, so none of these is taken from whoever offered the leg.

import { isTokenContract } from '../../trust/payment-pins.js'
import { parseAddress } from '../../trust/evm-address.js'
import { BITCOIN_ASSET, ETHEREUM_CODE, NATIVE_SYMBOL, readDirectAsset } from '../assets.js'
import type { DirectAsset } from '../assets.js'
import type { AssetRef, NetworkCost, PayeeJudge, QuotedLeg } from '../types.js'

/** What a Crypto answers for the price of moves: what the person is shown, and the most the transactions may cost. */
export interface Priced {
  readonly fee: bigint
  readonly reserve: bigint
}

/** The coin a transfer of `asset` pays the network in. */
export const transferFeeAsset = (asset: DirectAsset): AssetRef =>
  asset.kind === 'bitcoin' ? BITCOIN_ASSET : { code: ETHEREUM_CODE, asset: asset.network === 'mainnet' ? NATIVE_SYMBOL : `${NATIVE_SYMBOL}@${asset.network}` }

export type TransferRefusalReason = 'destination' | 'lost-funds'

export type TransferTarget =
  | { readonly ok: true, readonly target: string }
  | { readonly ok: false, readonly reason: TransferRefusalReason, readonly words: string }

/**
 * Where a transfer of `asset` to `destination` is signed to (the token's contract for a token), or why nothing sent there could come back. The active Crypto of the coin says whether the address is one of
 * the coin's; what loses the money whatever a Crypto says is the browser's own rule. Throws when no Crypto judged it, which says nothing of the address.
 */
export async function transferTarget (asset: DirectAsset, destination: string, judge: PayeeJudge): Promise<TransferTarget> {
  const refuse = (reason: TransferRefusalReason, words: string): TransferTarget => ({ ok: false, reason, words })
  const bitcoin = asset.kind === 'bitcoin'
  const outOfForm = refuse('destination', bitcoin ? 'not a Bitcoin address' : 'not an Ethereum address')
  if (!bitcoin) {
    const bytes = parseAddress(destination)
    if (bytes === null) return outOfForm
    if (bytes.every((byte) => byte === 0)) return refuse('lost-funds', 'the zero address cannot give funds back')
    if (isTokenContract(destination)) return refuse('lost-funds', 'a token contract cannot give funds back')
  }
  const verdict = await judge(transferFeeAsset(asset), destination)
  if (verdict === 'unjudged') throw new Error('no Crypto of this coin said whether the payee can be paid')
  if (verdict === 'refused') return outOfForm
  return { ok: true, target: asset.kind === 'token' ? asset.token.contract : destination }
}

/** Whether the asset is one of a test network, which is offered only while the person has test networks on. */
export const isTestAsset = (asset: AssetRef): boolean => {
  const read = readDirectAsset(asset)
  return read !== undefined && read.kind !== 'bitcoin' && read.test
}

/**
 * A transfer as the person is shown it: what the browser will do, priced by the Crypto of its coin, which is the whole of its fee. Custody and who can stop it are facts of
 * the browser's own send, so none of them is the answer's: a send has no time limit, no protocol and no rate either. Undefined for an asset no transfer moves.
 */
export function transferLeg (leg: QuotedLeg, priced: Priced): QuotedLeg | undefined {
  const asset = readDirectAsset(leg.from)
  if (asset === undefined) return undefined
  const paidIn = transferFeeAsset(asset)
  // A payee that is a contract can cost more than an account when it is paid the chain's own coin.
  const network: NetworkCost = asset.kind === 'bitcoin' ? { kind: 'coins', amount: priced.fee } : { kind: 'gas', asset: paidIn, amount: priced.reserve, ...(asset.kind === 'ether' ? { byPayee: true } : {}) }
  const { timelockBlocks: _lock, protocol: _protocol, rate: _rate, ...sent } = leg
  return { ...sent, fee: { asset: paidIn, amount: priced.fee }, network, custody: 'none', whoCanStop: ['nobody'], ...(asset.kind === 'token' ? { target: asset.token.contract } : {}) }
}

/** `transferTarget` for a leg's asset; refused for an asset no transfer moves. */
export async function transferTargetOf (from: AssetRef, destination: string, judge: PayeeJudge): Promise<TransferTarget> {
  const asset = readDirectAsset(from)
  return asset === undefined ? { ok: false, reason: 'destination', words: 'not a transfer this browser makes' } : await transferTarget(asset, destination, judge)
}
