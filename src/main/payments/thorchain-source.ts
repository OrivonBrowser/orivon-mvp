// THORChain as a source of the facilitator registry: the facilitator over the node standard and the paying site's Ethereum reads, the row
// that stands for it, and the assets a route may start from. The executor that runs its legs is `executors/thorchain.ts`.

import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import { createThorchainFacilitator, THORCHAIN_ID, THORCHAIN_NAME } from '../../payments/facilitators/thorchain.js'
import { thorchainSupportedAssets } from '../../payments/facilitators/thorchain-assets.js'
import type { ThorchainPorts } from './executors/thorchain-ports.js'
import type { FacilitatorSource } from './facilitator-registry.js'
import { PAYMENT_KEY } from './facilitator-registry.js'
import { BITCOIN_USES, ETHEREUM_USES } from './facilitator-uses.js'

/** The row the registry lists for the built-in THORChain facilitator. */
export const thorchainRow = (): NewBuiltIn => ({ builtIn: true, id: THORCHAIN_ID, type: 'payment', key: PAYMENT_KEY, name: THORCHAIN_NAME, icon: 'thorchain', uses: [...ETHEREUM_USES, ...BITCOIN_USES, { code: 'THORNODE_NET_0_1' }], installedAt: 0 })

export interface ThorchainSourceDeps {
  readonly now: () => number
  readonly receiptsProvable: () => boolean
  /** The ports of the site at `origin`. */
  readonly portsFor: (origin: string) => ThorchainPorts
}

export function thorchainSource (deps: ThorchainSourceDeps): FacilitatorSource {
  return {
    rowId: THORCHAIN_ID,
    assets: thorchainSupportedAssets,
    create (origin) {
      // The ports are made when a quote asks, so the facilitator exists before the standards do and answers nothing until they have started.
      const idle = new AbortController().signal
      return createThorchainFacilitator({
        now: deps.now,
        receiptsProvable: deps.receiptsProvable,
        bitcoinNetwork: 'mainnet',
        ethereumChain: async (signal) => await deps.portsFor(origin).eth.chainId(signal ?? idle),
        ethereumFees: async (signal) => await deps.portsFor(origin).eth.fees(signal ?? idle).catch((): null => null),
        bitcoinFeeRate: async (signal) => await deps.portsFor(origin).btc.feeRate(signal ?? idle).catch((): null => null),
        code: async (address, signal) => await deps.portsFor(origin).code(address, signal ?? idle),
        thornode: {
          quote: async (request, signal) => await deps.portsFor(origin).thornode.quote(request, signal ?? idle),
          inboundAddresses: async (signal) => await deps.portsFor(origin).thornode.inboundAddresses(signal ?? idle)
        }
      })
    }
  }
}
