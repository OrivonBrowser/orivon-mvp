// Uniswap as a source of the facilitator registry: the row that stands for it and the facilitator over the paying site's reads. Its executor is
// `executors/uniswap.ts`.

import { directSupportedAssets } from '../../payments/assets.js'
import { createUniswapFacilitator, UNISWAP_ID, UNISWAP_NAME } from '../../payments/facilitators/uniswap.js'
import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import type { UniswapPorts } from './executors/uniswap.js'
import type { FacilitatorSource } from './facilitator-registry.js'
import { PAYMENT_KEY } from './facilitator-registry.js'
import { ETHEREUM_USES } from './facilitator-uses.js'

/** The row the registry lists for the built-in Uniswap facilitator. */
export const uniswapRow = (): NewBuiltIn => ({ builtIn: true, id: UNISWAP_ID, type: 'payment', key: PAYMENT_KEY, name: UNISWAP_NAME, icon: 'uniswap', uses: ETHEREUM_USES, installedAt: 0 })

export interface UniswapSourceDeps {
  readonly now: () => number
  readonly receiptsProvable: () => boolean
  /** The ports of the site at `origin`. */
  readonly portsFor: (origin: string) => UniswapPorts
}

/** The coin and the tokens Uniswap swaps between on mainnet; the planner may ask quotes for these and read an accept in them. */
const swapAssets = () => directSupportedAssets(false).filter((entry) => entry.asset.code === 'ETH_0_1' && entry.asset.asset !== 'WETH')

export function uniswapSource (deps: UniswapSourceDeps): FacilitatorSource {
  return {
    rowId: UNISWAP_ID,
    assets: swapAssets,
    create (origin) {
      const signal = new AbortController().signal
      // The ports are made when a quote asks, so a facilitator exists before the standards do and answers nothing until they have started.
      const read = async <T>(work: (ports: UniswapPorts, cancel: AbortSignal) => Promise<T>, cancel: AbortSignal | undefined): Promise<T | null> => {
        try {
          return await work(deps.portsFor(origin), cancel ?? signal)
        } catch {
          return null
        }
      }
      return createUniswapFacilitator({
        now: deps.now,
        receiptsProvable: deps.receiptsProvable,
        ethereumChain: async (cancel) => await read(async ({ eth }, stop) => await eth.chainId(stop), cancel),
        ethereumFees: async (cancel) => await read(async ({ eth }, stop) => await eth.fees(stop), cancel),
        call: async (to, data, cancel) => await read(async ({ call }, stop) => await call(to, data, stop), cancel)
      })
    }
  }
}
