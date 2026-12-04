// The rows of the Bitcoin node and the prices node the browser ships. Each is described as a row that runs a bundle (`NewBuiltIn.hosted`): its principal, origin and
// declaration are an installed network node's, from the declaration the bundle carries, and its files are the browser's own (src/packages/nodes/). Their ids and keys are
// the ones a profile already holds its order, switches and private-window choices under.
import {
  BITCOIN_DECLARATION, BITCOIN_KEY, BITCOIN_NAME, BITCOIN_ROW_ID, NODES_ORIGIN, PRICES_DECLARATION, PRICES_KEY, PRICES_NAME, PRICES_ROW_ID, embeddedNodesBundleHash
} from '../../../packages/nodes/main/index.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'

export const nodesSource = (): readonly NewBuiltIn[] => {
  const bundleHash = embeddedNodesBundleHash()
  const hosted = (declaration: NonNullable<NewBuiltIn['hosted']>['declaration']): NonNullable<NewBuiltIn['hosted']> =>
    ({ origin: NODES_ORIGIN, declaration, declarationHash: declarationHashOf(declaration), ...(bundleHash === undefined ? {} : { bundleHash }) })
  return [
    { builtIn: true, id: BITCOIN_ROW_ID, type: 'network-node', key: BITCOIN_KEY, name: BITCOIN_NAME, hosted: hosted(BITCOIN_DECLARATION), installedAt: 0 },
    { builtIn: true, id: PRICES_ROW_ID, type: 'network-node', key: PRICES_KEY, name: PRICES_NAME, hosted: hosted(PRICES_DECLARATION), installedAt: 0 }
  ]
}
