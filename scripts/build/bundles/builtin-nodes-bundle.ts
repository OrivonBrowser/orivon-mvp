// The files of the built-in network nodes, made for the browser to carry: the page script of each node, bundled from src/packages/nodes/integration/ into one file with
// nothing to load beside it, put together with the pages and the manifest of the two declarations and pinned by src/main/shipped-bundle/assemble.ts.
// electron.vite.config.ts embeds the result in the main build; a unit test builds it the same way.
import { assembleNodes } from '../../../src/packages/nodes/main/assemble.js'
import { BITCOIN_DECLARATION_ID, NODES_ORIGIN, PRICES_DECLARATION_ID } from '../../../src/packages/nodes/integration/declaration.js'
import type { EmbeddedBundle } from '../../../src/main/shipped-bundle/assemble.js'
import { shippedRecord } from './embed-bundle-plugin.js'
import type { ShippedIntegrationRecord } from './embed-bundle-plugin.js'
import { pageScript } from './page-script.js'

export const BUILTIN_NODES_BITCOIN_SOURCE = 'src/packages/nodes/integration/bitcoin-host.ts'
export const BUILTIN_NODES_PRICES_SOURCE = 'src/packages/nodes/integration/prices-host.ts'

export async function builtinNodesBundle (root: string): Promise<EmbeddedBundle> {
  return await assembleNodes({
    bitcoin: await pageScript(root, BUILTIN_NODES_BITCOIN_SOURCE, 'orivonNodes'),
    prices: await pageScript(root, BUILTIN_NODES_PRICES_SOURCE, 'orivonNodes')
  })
}

/** What the build writes beside the browser for the two nodes: one record for each, since a provider names each under its own declaration id. */
export function builtinNodesRecords (bundle: Pick<EmbeddedBundle, 'origin' | 'bundleHash'>): readonly ShippedIntegrationRecord[] {
  if (bundle.origin !== NODES_ORIGIN) throw new Error(`the nodes bundle is served as ${bundle.origin}, not ${NODES_ORIGIN}`)
  return [shippedRecord('builtin-nodes-bitcoin', BITCOIN_DECLARATION_ID, bundle), shippedRecord('builtin-nodes-prices', PRICES_DECLARATION_ID, bundle)]
}
