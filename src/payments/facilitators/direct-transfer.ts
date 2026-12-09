// The direct transfer: the same asset from the person to the payee, with nothing in between. It serves Ether, the pinned tokens
// and Bitcoin, never a pair of two assets, and holds no one's funds at any moment. `quote` asks for the chain and the going fee
// and nothing about the person or the payee; `prepare` runs here, checks the destination and sends nothing to anyone.

import { parseAddress } from '../../wallet/sign-payloads/eth-address.js'
import { isPinnedContract } from '../../wallet/eth/tokens.js'
import { decodeAddress } from '../../wallet/btc/btc-address.js'
import { BITCOIN_ASSET, ETHEREUM_CODE, NATIVE_SYMBOL, readDirectAsset } from '../assets.js'
import type { DirectAsset } from '../assets.js'
import { FeeUnreadable } from '../facilitator.js'
import type { Facilitator, PrepareDetails, PreparedLeg } from '../facilitator.js'
import { btcFeeOf, btcPricedRate, btcRateInBounds, ethFeeOf, ethFeesInBounds, ETHER_TRANSFER_GAS, TOKEN_TRANSFER_GAS_ESTIMATE } from '../fees.js'
import { gasReserve } from '../gas-reserve.js'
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
  /** Whether a receipt on Ethereum mainnet can be proven: provisionally, that the person's first Ethereum node is on and working (`src/main/payments/receipts-provable.ts`). While it cannot, a mainnet asset gets no route: the funds would leave and the leg could never be called done. */
  readonly receiptsProvable: () => boolean
  /** The chain id the wallet's Ethereum reads answer on, or null when none does. A route exists only on that chain, so a signature is never asked for a chain the transaction cannot be built on. */
  readonly ethereumChain: (signal?: AbortSignal) => Promise<number | null>
  /** What the Ethereum node says a transaction should pay now, or null. */
  readonly ethereumFees: (signal?: AbortSignal) => Promise<EthFees | null>
  /** Satoshis per virtual byte for the next block or two, or null. */
  readonly bitcoinFeeRate: (signal?: AbortSignal) => Promise<number | null>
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

  /**
   * The fee the sheet shows and what the network charges on top of the amount, from one read of the going fee; null when no route can be offered, and a `FeeUnreadable` when the
   * going fee could not be read. The network charge is the most gas the executor would sign for the transfer: a payee that is a contract can need more than an account does.
   */
  async function costOf (asset: DirectAsset, signal: AbortSignal | undefined): Promise<Cost | null> {
    if (asset.kind === 'bitcoin') {
      const rate = await deps.bitcoinFeeRate(signal).catch((): null => null)
      if (!btcRateInBounds(rate)) throw new FeeUnreadable()
      return { fee: btcFeeOf(rate), network: { kind: 'bitcoin', rate: btcPricedRate(rate) } }
    }
    if (!asset.test && !deps.receiptsProvable()) return null
    if (await deps.ethereumChain(signal) !== asset.chainId) return null
    const fees = await deps.ethereumFees(signal).catch((): null => null)
    if (!ethFeesInBounds(fees)) throw new FeeUnreadable()
    const gas = { kind: 'gas', asset: nativeOf(asset) } as const
    const network: NetworkCost = asset.kind === 'ether'
      ? { ...gas, amount: gasReserve({ kind: 'ether-transfer', payee: 'account' }, fees), contractAmount: gasReserve({ kind: 'ether-transfer', payee: 'contract' }, fees) }
      : { ...gas, amount: gasReserve({ kind: 'token-transfer' }, fees) }
    // The sheet shows the fee a plain transfer has; the network charge is the cap the executor signs under.
    return { fee: ethFeeOf(asset.kind === 'ether' ? ETHER_TRANSFER_GAS : TOKEN_TRANSFER_GAS_ESTIMATE, fees), network }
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
      } catch (error) {
        if (error instanceof FeeUnreadable) throw error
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
