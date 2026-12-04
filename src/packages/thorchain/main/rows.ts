// The row of the THORNode node the browser ships. It is described as a row that runs a bundle (`NewBuiltIn.hosted`): its principal, origin and declaration are an installed network
// node's, from the declaration the bundle carries, and its files are the browser's own. Its id and key are the ones a profile already holds its order, switches and
// private-window choices under.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { THORCHAIN_ORIGIN, THORNODE_DECLARATION, THORNODE_KEY, THORNODE_NAME, THORNODE_ROW_ID } from '../integration/declaration.js'
import { embeddedThorchainBundleHash } from './embedded.js'

export const thorchainRows = (): readonly NewBuiltIn[] => {
  const bundleHash = embeddedThorchainBundleHash()
  const hosted: NonNullable<NewBuiltIn['hosted']> =
    { origin: THORCHAIN_ORIGIN, declaration: THORNODE_DECLARATION, declarationHash: declarationHashOf(THORNODE_DECLARATION), ...(bundleHash === undefined ? {} : { bundleHash }) }
  return [{ builtIn: true, id: THORNODE_ROW_ID, type: 'network-node', key: THORNODE_KEY, name: THORNODE_NAME, hosted, installedAt: 0 }]
}
