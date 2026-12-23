// The payment integrations the person installed, as the payments side of the main process uses them: a facilitator for the planner, the
// steps and status the executor needs, and the assets each can start a route from. Every call goes through the router as the payments
// principal, on behalf of the paying site, to the provider of that one row; a row that is off or gone is asked nothing.

import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { FACILITATOR_CODE } from '../../integrations/dependency-graph.js'
import { BITCOIN_DECIMALS, ETHEREUM_CODE, ETHEREUM_DECIMALS, LIGHTNING, readDirectAsset } from '../../payments/assets.js'
import { readDeclaredLegs } from '../../payments/declared-legs.js'
import { isTestAsset } from '../../payments/facilitators/transfer.js'
import type { DeclaredLeg } from '../../payments/declared-legs.js'
import type { Facilitator, LegKey } from '../../payments/facilitator.js'
import type { EthFees } from '../../payments/fees.js'
import type { PayeeJudge, SupportedAsset } from '../../payments/types.js'
import { sameAsset } from '../../payments/types.js'
import type { StandardRouter } from '../standards/standard-router.js'
import { createChannelFacilitator, createChannelMemory, declaredLegsOf, legKey, readNextStep, stepsKey } from './facilitator-channel.js'
import type { ChannelCall, NextStep } from './facilitator-channel.js'
import type { ChannelExecutorDeps } from './executors/facilitator-channel.js'
import type { InstalledFacilitators } from './facilitator-registry.js'

export interface ChannelFacilitatorsDeps {
  readonly entries: () => readonly IntegrationEntry[]
  /** The router's internal door, or undefined until the standards have started. */
  readonly callInternal: () => StandardRouter['callInternal'] | undefined
  /** Counts a malformed answer against the integration behind `principal`. */
  readonly strike: (principal: string, reason: string) => void
  readonly now: () => number
  /** Whether the browser can check a receipt: a route whose delivery it could never confirm is not offered, as the built-in ones are not. */
  readonly receiptsProvable: () => boolean
  /** What the Ether node says a transaction should pay now for the site at `origin`, or null: the gas a leg needs beside its input is reserved at it. */
  readonly ethereumFees?: (origin: string, signal: AbortSignal | undefined) => Promise<EthFees | null>
  /** The same for a Bitcoin deposit, in satoshis per virtual byte. */
  readonly bitcoinFeeRate?: (origin: string, signal: AbortSignal | undefined) => Promise<number | null>
  /** Who says, for the site at `origin`, whether the payee of a transfer can be paid. */
  readonly payee?: (origin: string) => PayeeJudge
  /** Whether the person has test networks on. Left out, off: a route of a test network's asset is not offered. */
  readonly testNetworks?: () => boolean
  /** Makes the key of one leg for the paying site. Left out, a leg that asks for one is not offered. */
  readonly takeLegKey?: (origin: string, signal: AbortSignal) => Promise<LegKey>
}

export interface ChannelFacilitators extends InstalledFacilitators {
  readonly stepsOf: ChannelExecutorDeps['stepsOf']
  readonly statusOf: (facilitator: string, origin: string, transaction: string, signal: AbortSignal, keep?: string) => Promise<unknown>
  /** The later step the facilitator asks the person to sign, paying `address`; rejects when it cannot be asked or read. */
  readonly nextOf: (facilitator: string, origin: string, transaction: string, keep: string, request: { readonly address: string, readonly feeRate: number }, signal: AbortSignal) => Promise<NextStep>
  /** Whether a row of the registry is an installed payment integration. */
  readonly isInstalled: (facilitatorId: string) => boolean
}

const rowOf = (entries: readonly IntegrationEntry[], id: string): IntegrationEntry | undefined =>
  entries.find((entry) => entry.id === id && entry.type === 'payment' && !entry.builtIn)

/** Whether the browser must be able to check an Ethereum receipt to carry a route out: it spends or delivers an asset of Ethereum, on no test network. */
const needsReceipts = (leg: DeclaredLeg): boolean => (leg.from.code === ETHEREUM_CODE || leg.to.code === ETHEREUM_CODE) && !isTestAsset(leg.from)

/**
 * The assets a row brings to the planner, once each: the coin or token each declared route takes in, and an invoice for a route that ends in one, since only an ask for an
 * asset listed here is planned at all (`composeRoutes`).
 */
export function startingAssets (entry: IntegrationEntry, offers: (leg: DeclaredLeg) => boolean = () => true): readonly SupportedAsset[] {
  const out: SupportedAsset[] = []
  for (const leg of declaredLegsOf(entry)) {
    const direct = readDirectAsset(leg.from)
    if (direct === undefined || !offers(leg) || out.some((have) => sameAsset(have.asset, leg.from))) continue
    out.push({ asset: leg.from, decimals: direct.kind === 'bitcoin' ? BITCOIN_DECIMALS : direct.kind === 'ether' ? ETHEREUM_DECIMALS : direct.token.decimals })
  }
  if (declaredLegsOf(entry).some((leg) => offers(leg) && sameAsset(leg.to, LIGHTNING))) out.push({ asset: LIGHTNING, decimals: BITCOIN_DECIMALS })
  return out
}

export function createChannelFacilitators (deps: ChannelFacilitatorsDeps): ChannelFacilitators {
  const memory = createChannelMemory(deps.now)
  const offers = (leg: DeclaredLeg): boolean => (!isTestAsset(leg.from) || deps.testNetworks?.() === true) && (!needsReceipts(leg) || deps.receiptsProvable())

  async function askRow (facilitator: string, origin: string, fn: 'status' | 'next', args: readonly unknown[], signal: AbortSignal): Promise<unknown> {
    const entry = rowOf(deps.entries(), facilitator)
    if (entry === undefined) throw new Error('the facilitator is not installed')
    return await callFor(entry, origin)(fn, args, signal)
  }

  function callFor (entry: IntegrationEntry, origin: string): ChannelCall {
    return async (fn, args, signal) => {
      const callInternal = deps.callInternal()
      if (callInternal === undefined || entry.principal === undefined) throw new Error('the standards have not started')
      return await callInternal(PAYMENTS_PRINCIPAL, FACILITATOR_CODE, fn, args, { provider: entry.principal, onBehalfOf: origin, ...(signal === undefined ? {} : { signal }) })
    }
  }

  return {
    create (entry, origin): Facilitator | undefined {
      const read = readDeclaredLegs(entry.declaration?.type === 'payment' ? entry.declaration.legs : [])
      if (!read.ok || !read.legs.some(offers) || entry.origin === undefined || entry.principal === undefined) return undefined
      const { principal } = entry
      return createChannelFacilitator({
        entry: () => rowOf(deps.entries(), entry.id),
        call: callFor(entry, origin),
        memory,
        now: deps.now,
        offers,
        strike: (reason) => { deps.strike(principal, reason) },
        ...(deps.bitcoinFeeRate === undefined ? {} : { bitcoinFeeRate: async (signal: AbortSignal | undefined) => await deps.bitcoinFeeRate?.(origin, signal) ?? null }),
        ...(deps.payee === undefined ? {} : { payee: deps.payee(origin) }),
        ...(deps.takeLegKey === undefined ? {} : { takeKey: async (signal: AbortSignal) => await (deps.takeLegKey as NonNullable<ChannelFacilitatorsDeps['takeLegKey']>)(origin, signal) }),
        ...(deps.ethereumFees === undefined ? {} : { ethereumFees: async (signal: AbortSignal | undefined) => await deps.ethereumFees?.(origin, signal) ?? null })
      })
    },
    assets: (entry) => startingAssets(entry, offers),
    stepsOf: (facilitator, leg, destination) => memory.steps(stepsKey(legKey(facilitator, leg), destination)),
    statusOf: async (facilitator, origin, transaction, signal, keep) => await askRow(facilitator, origin, 'status', keep === undefined ? [transaction] : [transaction, keep], signal),
    async nextOf (facilitator, origin, transaction, keep, request, signal) {
      const step = readNextStep(await askRow(facilitator, origin, 'next', [transaction, keep, { address: request.address, feeRate: request.feeRate }], signal))
      if (step === undefined) throw new Error('the facilitator answered a step that cannot be read')
      return step
    },
    isInstalled: (facilitatorId) => rowOf(deps.entries(), facilitatorId) !== undefined
  }
}
