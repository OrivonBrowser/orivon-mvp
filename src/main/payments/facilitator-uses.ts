// What the built-in facilitators' rows say they use: the codes their executors ask the router as the payments principal
// (`executors/router-ports.ts` and the two router ports beside it). The rows show it under the same "Uses" line as every other
// row, and the Health view reads a missing answer to one of these as a facilitator that needs setup.
import type { EntryUse } from '../../integrations/registry-model.js'

/** Ethereum: reads, the broadcast of a signed transaction, and the wallet that gives the address and the signature. */
export const ETHEREUM_USES: readonly EntryUse[] = [{ code: 'ETH_NET_0_1_READONLY' }, { code: 'ETH_NET_0_1' }, { code: 'ETH_0_1' }]

/** Bitcoin: reads, the broadcast of a signed transaction, and the wallet that builds and signs it. */
export const BITCOIN_USES: readonly EntryUse[] = [{ code: 'BTC_NET_0_1_READONLY' }, { code: 'BTC_NET_0_1' }, { code: 'BTC_0_1' }]
