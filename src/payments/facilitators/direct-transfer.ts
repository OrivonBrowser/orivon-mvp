// The direct transfer: the same asset from the person to the payee, with nothing in between. It serves Ether, the pinned tokens
// and Bitcoin, never a pair of two assets, and holds no one's funds at any moment. `quote` asks for the chain and the going fee
// and nothing about the person or the payee; `prepare` runs here, checks the destination and sends nothing to anyone.

import { parseAddress, toChecksumAddress } from '../../wallet/sign-payloads/eth-address.js'
import { encodeTransfer } from '../../wallet/eth/eth-token-calls.js'
import { isPinnedContract } from '../../wallet/eth/tokens.js'
import { decodeAddress } from '../../wallet/btc/btc-address.js'
import { BITCOIN_ASSET, ETHEREUM_CODE, NATIVE_SYMBOL, readDirectAsset } from '../assets.js'
import type { DirectAsset } from '../assets.js'
import type { Facilitator, PrepareDetails, PreparedLeg } from '../facilitator.js'
import { btcFeeOf, btcPricedRate, btcRateInBounds, ethFeeOf, ethFeesInBounds, ETHER_TRANSFER_GAS, gasLimitOf, TOKEN_TRANSFER_GAS_ESTIMATE, TOKEN_TRANSFER_GAS_LIMIT } from '../fees.js'
import type { EthFees } from '../fees.js'
import type { AssetRef, Leg, LegRequest, NetworkCost, QuotedLeg } from '../types.js'
import { sameAsset } from '../types.js'
import { isUnits } from '../units.js'

export const DIRECT_TRANSFER_ID = 'builtin:direct-transfer'
export const DIRECT_TRANSFER_ORIGIN = 'orivon://direct-transfer'
/** The name the registry row and the sheet show. */
export const DIRECT_TRANSFER_NAME = 'Direct transfer (built in)'

/** How long a quoted fee is shown as current. */
export const QUOTE_LIFETIME_MS = 60_000

const ETHEREUM_DURATION = { expected: 60, worst: 1800 }
const BITCOIN_DURATION = { expected: 600, worst: 7200 }

const IF_IT_FAILS = 'Nothing leaves your wallet until you confirm each signature. A transaction the network never mines leaves your funds where they were.'

interface Cost {
  readonly fee: bigint
  readonly network: NetworkCost
}

export type DirectRefusalReason = 'leg' | 'destination' | 'lost-funds' | 'amount'

/** A leg that is not prepared. The message is for the person's log. */
export class DirectTransferRefusal extends Error {
  override readonly name = 'DirectTransferRefusal'
  constructor (readonly reason: DirectRefusalReason, message: string) { super(message) }
}

export interface DirectTransferDeps {
  readonly now: () => number
  /** Whether the person has Ethereum test networks on (`developer.ethTestnets`). While off, a test network's asset gets no route. */
  readonly testNetworks: () => boolean
  /** Whether a receipt on Ethereum mainnet can be proven, which takes the built-in light client. While it cannot, a mainnet asset gets no route: the funds would leave and the leg could never be called done. */
  readonly receiptsProvable: () => boolean
  /** The chain id the wallet's Ethereum reads answer on, or null when none does. A route exists only on that chain, so a signature is never asked for a chain the transaction cannot be built on. */
  readonly ethereumChain: (signal?: AbortSignal) => Promise<number | null>
  /** What the Ethereum node says a transaction should pay now, or null. */
  readonly ethereumFees: (signal?: AbortSignal) => Promise<EthFees | null>
  /** Satoshis per virtual byte for the next block or two, or null. */
  readonly bitcoinFeeRate: (signal?: AbortSignal) => Promise<number | null>
  /** The gas the person's node says a call from the paying address needs, or null when it cannot say. Absent, a leg's network fee stays what the quote states. */
  readonly estimateGas?: (call: { readonly to: string, readonly value?: bigint, readonly data?: Uint8Array }, signal?: AbortSignal) => Promise<number | null>
}

/** Whether the asset is one a direct transfer moves, and on a network this person may use. */
function usable (asset: DirectAsset | undefined, testNetworks: boolean): asset is DirectAsset {
  return asset !== undefined && (asset.kind === 'bitcoin' || !asset.test || testNetworks)
}

const nativeOf = (asset: DirectAsset): AssetRef => asset.kind === 'bitcoin' ? BITCOIN_ASSET : { code: ETHEREUM_CODE, asset: asset.network === 'mainnet' ? NATIVE_SYMBOL : `${NATIVE_SYMBOL}@${asset.network}` }

export function createDirectTransferFacilitator (deps: DirectTransferDeps): Facilitator {
  const direct = (from: AssetRef, to: AssetRef): DirectAsset | undefined => {
    if (!sameAsset(from, to)) return undefined
    const asset = readDirectAsset(from)
    return usable(asset, deps.testNetworks()) ? asset : undefined
  }

  /** The fee the sheet shows and what the network charges on top of the amount, from one read of the going fee; null when no route can be offered. */
  async function costOf (asset: DirectAsset, signal: AbortSignal | undefined): Promise<Cost | null> {
    if (asset.kind === 'bitcoin') {
      const rate = await deps.bitcoinFeeRate(signal)
      return btcRateInBounds(rate) ? { fee: btcFeeOf(rate), network: { kind: 'bitcoin', rate: btcPricedRate(rate) } } : null
    }
    if (!asset.test && !deps.receiptsProvable()) return null
    if (await deps.ethereumChain(signal) !== asset.chainId) return null
    const fees = await deps.ethereumFees(signal)
    if (!ethFeesInBounds(fees)) return null
    const estimate = asset.kind === 'ether' ? ETHER_TRANSFER_GAS : TOKEN_TRANSFER_GAS_ESTIMATE
    // The executor signs with the node's estimate and a quarter more and needs that much on the Ether balance; a plain transfer is priced at the estimate it has.
    return { fee: ethFeeOf(estimate, fees), network: { kind: 'gas', asset: nativeOf(asset), amount: ethFeeOf(gasLimitOf(estimate, TOKEN_TRANSFER_GAS_LIMIT), fees) } }
  }

  return {
    id: DIRECT_TRANSFER_ID,
    origin: DIRECT_TRANSFER_ORIGIN,
    mechanisms: ['transfer'],
    serves: (from, to) => direct(from, to) !== undefined,

    async quote (request: LegRequest, signal): Promise<readonly QuotedLeg[]> {
      const asset = direct(request.from, request.to)
      if (asset === undefined || !isUnits(request.amount)) return []
      let cost: Cost | null
      try {
        cost = await costOf(asset, signal)
      } catch {
        return []
      }
      if (cost === null) return []
      return [{
        from: request.from,
        to: request.to,
        mechanism: 'transfer',
        input: request.amount,
        output: request.amount,
        fee: { asset: nativeOf(asset), amount: cost.fee },
        network: cost.network,
        expiresAt: deps.now() + QUOTE_LIFETIME_MS,
        duration: asset.kind === 'bitcoin' ? BITCOIN_DURATION : ETHEREUM_DURATION,
        custody: 'none',
        whoCanStop: ['nobody'],
        ifItFails: IF_IT_FAILS,
        ...(asset.kind === 'token' ? { target: asset.token.contract } : {})
      }]
    },

    async networkFor (leg: Leg, payee: string, signal): Promise<NetworkCost | null | undefined> {
      const asset = direct(leg.from, leg.to)
      const bytes = parseAddress(payee)
      if (deps.estimateGas === undefined || asset === undefined || asset.kind === 'bitcoin' || bytes === null) return undefined
      const to = toChecksumAddress(bytes)
      try {
        const fees = await deps.ethereumFees(signal)
        if (!ethFeesInBounds(fees)) return null
        // The executor's own read: the node's estimate for the payment to this payee, held to the bounds of a transfer, and the quarter more it signs with.
        const read = await deps.estimateGas(asset.kind === 'token' ? { to: asset.token.contract, data: encodeTransfer(to, leg.output) } : { to, value: leg.output }, signal)
        if (read === null) return null
        const estimate = BigInt(read)
        if (estimate < (asset.kind === 'ether' ? ETHER_TRANSFER_GAS : 1n) || estimate > TOKEN_TRANSFER_GAS_LIMIT) return null
        return { kind: 'gas', asset: nativeOf(asset), amount: ethFeeOf(gasLimitOf(estimate, TOKEN_TRANSFER_GAS_LIMIT), fees) }
      } catch {
        return null
      }
    },

    async prepare (leg: Leg, details: PrepareDetails): Promise<PreparedLeg> {
      const asset = direct(leg.from, leg.to)
      if (asset === undefined) throw new DirectTransferRefusal('leg', 'not a leg of this facilitator')
      if (leg.input !== leg.output) throw new DirectTransferRefusal('amount', 'a direct transfer delivers what it takes')
      if (asset.kind === 'bitcoin') {
        if (decodeAddress(details.destination) === null) throw new DirectTransferRefusal('destination', 'not a Bitcoin address')
        return { input: leg.input, output: leg.output, fee: leg.fee, target: details.destination }
      }
      const bytes = parseAddress(details.destination)
      if (bytes === null) throw new DirectTransferRefusal('destination', 'not an Ethereum address')
      if (bytes.every((byte) => byte === 0)) throw new DirectTransferRefusal('lost-funds', 'the zero address cannot give funds back')
      if (isPinnedContract(details.destination)) throw new DirectTransferRefusal('lost-funds', 'a token contract cannot give funds back')
      return { input: leg.input, output: leg.output, fee: leg.fee, target: asset.kind === 'token' ? asset.token.contract : details.destination }
    }
  }
}
