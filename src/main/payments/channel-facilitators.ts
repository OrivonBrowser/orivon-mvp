// The payment integrations the person installed, as the payments side of the main process uses them: a facilitator for the planner, the
// steps and status the executor needs, and the assets each can start a route from. Every call goes through the router as the payments
// principal, on behalf of the paying site, to the provider of that one row; a row that is off or gone is asked nothing.

import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { FACILITATOR_CODE } from '../../integrations/dependency-graph.js'
import { readDirectAsset } from '../../payments/assets.js'
import { readDeclaredLegs } from '../../payments/declared-legs.js'
import type { Facilitator } from '../../payments/facilitator.js'
import type { EthFees } from '../../payments/fees.js'
import type { SupportedAsset } from '../../payments/types.js'
import { sameAsset } from '../../payments/types.js'
import type { StandardRouter } from '../standards/standard-router.js'
import { createChannelFacilitator, createChannelMemory, declaredLegsOf, legKey, stepsKey } from './facilitator-channel.js'
import type { ChannelCall } from './facilitator-channel.js'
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
}

export interface ChannelFacilitators extends InstalledFacilitators {
  readonly stepsOf: ChannelExecutorDeps['stepsOf']
  readonly statusOf: ChannelExecutorDeps['statusOf']
  /** Whether a row of the registry is an installed payment integration. */
  readonly isInstalled: (facilitatorId: string) => boolean
}

const rowOf = (entries: readonly IntegrationEntry[], id: string): IntegrationEntry | undefined =>
  entries.find((entry) => entry.id === id && entry.type === 'payment' && !entry.builtIn)

/** The assets a row can start a route from: the coin or token each declared route takes in, once each. */
export function startingAssets (entry: IntegrationEntry): readonly SupportedAsset[] {
  const out: SupportedAsset[] = []
  for (const leg of declaredLegsOf(entry)) {
    const direct = readDirectAsset(leg.from)
    if (direct === undefined || direct.kind === 'bitcoin' || out.some((have) => sameAsset(have.asset, leg.from))) continue
    out.push({ asset: leg.from, decimals: direct.kind === 'ether' ? 18 : direct.token.decimals })
  }
  return out
}

export function createChannelFacilitators (deps: ChannelFacilitatorsDeps): ChannelFacilitators {
  const memory = createChannelMemory(deps.now)

  function callFor (entry: IntegrationEntry, origin: string): ChannelCall {
    return async (fn, args, signal) => {
      const callInternal = deps.callInternal()
      if (callInternal === undefined || entry.principal === undefined) throw new Error('the standards have not started')
      return await callInternal(PAYMENTS_PRINCIPAL, FACILITATOR_CODE, fn, args, { provider: entry.principal, onBehalfOf: origin, ...(signal === undefined ? {} : { signal }) })
    }
  }

  return {
    create (entry, origin): Facilitator | undefined {
      if (!deps.receiptsProvable()) return undefined
      const read = readDeclaredLegs(entry.declaration?.type === 'payment' ? entry.declaration.legs : [])
      if (!read.ok || read.legs.length === 0 || entry.origin === undefined || entry.principal === undefined) return undefined
      const { principal } = entry
      return createChannelFacilitator({
        entry: () => rowOf(deps.entries(), entry.id),
        call: callFor(entry, origin),
        memory,
        now: deps.now,
        strike: (reason) => { deps.strike(principal, reason) },
        ...(deps.ethereumFees === undefined ? {} : { ethereumFees: async (signal: AbortSignal | undefined) => await deps.ethereumFees?.(origin, signal) ?? null })
      })
    },
    assets: (entry) => deps.receiptsProvable() ? startingAssets(entry) : [],
    stepsOf: (facilitator, leg, destination) => memory.steps(stepsKey(legKey(facilitator, leg), destination)),
    async statusOf (facilitator, origin, transaction, signal) {
      const entry = rowOf(deps.entries(), facilitator)
      if (entry === undefined) throw new Error('the facilitator is not installed')
      return await callFor(entry, origin)('status', [transaction], signal)
    },
    isInstalled: (facilitatorId) => rowOf(deps.entries(), facilitatorId) !== undefined
  }
}
