// The built-in direct transfer as a source of the facilitator registry: the facilitator over the Ethereum and Bitcoin reads of the paying
// site, the row that stands for it, and the executor that runs its legs.

import { directSupportedAssets } from '../../payments/assets.js'
import { createDirectTransferFacilitator, DIRECT_TRANSFER_ID, DIRECT_TRANSFER_NAME } from '../../payments/facilitators/direct-transfer.js'
import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import type { FacilitatorSource } from './facilitator-registry.js'
import { PAYMENT_KEY } from './facilitator-registry.js'
import type { PaymentPorts } from './executors/direct-transfer.js'

/** The row the registry lists for the built-in direct transfer. */
export const directTransferRow = (): NewBuiltIn => ({ builtIn: true, id: DIRECT_TRANSFER_ID, type: 'payment', key: PAYMENT_KEY, name: DIRECT_TRANSFER_NAME, installedAt: 0 })

export interface DirectTransferSourceDeps {
  readonly now: () => number
  readonly testNetworks: () => boolean
  readonly receiptsProvable: () => boolean
  /** The ports of the site at `origin`. */
  readonly portsFor: (origin: string) => PaymentPorts
  /** The Ethereum address the wallet pays from, read from the Account without asking the person; null when it cannot be spelled. Absent, the quote's network fee stands. */
  readonly payerAddress?: () => Promise<string | null>
}

export function directTransferSource (deps: DirectTransferSourceDeps): FacilitatorSource {
  const payerAddress = deps.payerAddress
  return {
    rowId: DIRECT_TRANSFER_ID,
    assets: () => directSupportedAssets(deps.testNetworks()),
    create (origin) {
      const signal = new AbortController().signal
      // The ports are made when a quote asks, so a facilitator exists before the standards do and answers nothing until they have started.
      const read = async <T>(work: (ports: PaymentPorts, cancel: AbortSignal) => Promise<T>, cancel: AbortSignal | undefined): Promise<T | null> => {
        try {
          return await work(deps.portsFor(origin), cancel ?? signal)
        } catch {
          return null
        }
      }
      return createDirectTransferFacilitator({
        now: deps.now,
        testNetworks: deps.testNetworks,
        receiptsProvable: deps.receiptsProvable,
        ethereumChain: async (cancel) => await read(async ({ eth }, stop) => await eth.chainId(stop), cancel),
        ethereumFees: async (cancel) => await read(async ({ eth }, stop) => await eth.fees(stop), cancel),
        bitcoinFeeRate: async (cancel) => await read(async ({ btc }, stop) => await btc.feeRate(stop), cancel),
        ...(payerAddress === undefined ? {} : {
          estimateGas: async (call, cancel) => await read(async ({ eth }, stop) => {
            const from = await payerAddress()
            return from === null ? null : await eth.estimateGas({ from, ...call }, stop)
          }, cancel)
        })
      })
    }
  }
}
