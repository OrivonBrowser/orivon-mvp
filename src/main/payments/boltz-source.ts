// Boltz as a source of the facilitator registry: the facilitator over the Boltz node and the person's Bitcoin node, the row that stands for it,
// and the assets a route may start from. The swaps it makes are kept in the swap store before anything is locked to them, and a refund key
// is taken from the wallet's refund chain with its index on disk before the key is returned, with a fresh address of the person's own to pay
// the refund to. The executor that runs its legs is `executors/boltz.ts`.

import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import { BITCOIN_DECIMALS } from '../../payments/assets.js'
import type { BoltzClient } from '../../payments/clients/boltz.js'
import { BITCOIN, BOLTZ_FACILITATOR_ID, BOLTZ_NAME, createBoltzFacilitator, LIGHTNING } from '../../payments/facilitators/boltz.js'
import type { BoltzNetwork, RefundAddress } from '../../payments/facilitators/boltz.js'
import type { BoltzPorts } from './executors/boltz-ports.js'
import type { FacilitatorSource } from './facilitator-registry.js'
import { PAYMENT_KEY } from './facilitator-registry.js'
import type { BoltzSwapStore } from './swap-store.js'

/** The row the registry lists for the built-in Boltz facilitator. */
export const boltzRow = (): NewBuiltIn => ({ builtIn: true, id: BOLTZ_FACILITATOR_ID, type: 'payment', key: PAYMENT_KEY, name: BOLTZ_NAME, installedAt: 0 })

/** How long the wallet has to give a refund key; it asks nobody. */
const KEY_READ_MS = 15_000

export interface BoltzSourceDeps {
  readonly now: () => number
  /** `regtest` only while a test build points Boltz at a loopback server; `mainnet` otherwise. */
  readonly network: BoltzNetwork
  readonly swaps: BoltzSwapStore
  /** The ports of the site at `origin`. */
  readonly portsFor: (origin: string) => BoltzPorts
  /** The client of the service for the site at `origin`. */
  readonly clientFor: (origin: string) => BoltzClient
  /** The name of the Account the refund keys are of: the main Account for Bitcoin. Left out, or undefined, a swap is kept without one. */
  readonly accountName?: () => Promise<string | undefined>
  /**
   * A fresh address of the person's own Bitcoin list for this swap's refund, taken (and kept by the wallet) before it is returned. It rejects when
   * the wallet cannot give one, and the swap is then not made. Left out, a swap refunds to the address that funded its lockup.
   */
  readonly refundAddress?: () => Promise<RefundAddress>
}

export function boltzSource (deps: BoltzSourceDeps): FacilitatorSource {
  return {
    rowId: BOLTZ_FACILITATOR_ID,
    // Lightning is where its legs end: the planner reads an invoice as a way to be paid only for an asset it lists.
    assets: () => [{ asset: BITCOIN, decimals: BITCOIN_DECIMALS }, { asset: LIGHTNING, decimals: BITCOIN_DECIMALS }],
    create (origin) {
      // The ports are made when a call asks, so the facilitator exists before the standards do and answers nothing until they have started.
      const idle = new AbortController().signal
      return createBoltzFacilitator({
        service: deps.clientFor(origin),
        network: deps.network,
        now: deps.now,
        tipHeight: async (signal) => await deps.portsFor(origin).chain.tip(signal ?? idle),
        refundKeys: {
          reserve: async () => {
            const index = deps.swaps.takeIndex()
            const publicKey = await deps.portsFor(origin).sign.refundKey(index, { origin }, AbortSignal.timeout(KEY_READ_MS))
            // The key's own Account is the one the wallet answered with just now; a name that cannot be read only leaves the swap without one.
            const account = await deps.accountName?.().catch((): undefined => undefined)
            // Last, so that a swap which fails before this takes no address of the wallet's: a refund address is never handed out twice.
            const payee = await deps.refundAddress?.()
            return { index, publicKey, ...(account === undefined ? {} : { account }), ...(payee === undefined ? {} : { payee }) }
          }
        },
        swaps: deps.swaps
      })
    }
  }
}
