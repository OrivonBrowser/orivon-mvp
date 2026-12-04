// The built-in network nodes' bundle: both pages, both scripts and the manifest that declares the two integrations, made by the assembly every shipped integration's
// bundle goes through (`../../../main/shipped-bundle/assemble.ts`). The build runs this once and embeds the result (embedded.ts).
import { BITCOIN_ENTRY, BITCOIN_SCRIPT_PATH, NODES_ORIGIN, NODES_VERSION, PRICES_ENTRY, PRICES_SCRIPT_PATH, nodesManifest } from '../integration/declaration.js'
import { BITCOIN_PAGE, PRICES_PAGE } from '../integration/pages.js'
import { assembleShipped } from '../../../main/shipped-bundle/assemble.js'
import type { EmbeddedBundle } from '../../../main/shipped-bundle/assemble.js'

/** The scripts the build made from `bitcoin-host.ts` and `prices-host.ts`. */
export interface NodesScripts {
  readonly bitcoin: string
  readonly prices: string
}

export async function assembleNodes (scripts: NodesScripts): Promise<EmbeddedBundle> {
  const pages = { [`/${BITCOIN_ENTRY}`]: BITCOIN_PAGE, [`/${PRICES_ENTRY}`]: PRICES_PAGE, [BITCOIN_SCRIPT_PATH]: scripts.bitcoin, [PRICES_SCRIPT_PATH]: scripts.prices }
  return await assembleShipped({ origin: NODES_ORIGIN, version: NODES_VERSION, pages, manifest: nodesManifest })
}
