// The row of the web3:// protocol the browser ships. It is described as a row that runs a bundle (`NewBuiltIn.hosted`): its principal, origin and
// declaration are an installed protocol's, from the declaration the bundle carries, and its files are the browser's own (src/main/builtin-web3/).
import { WEB3_DECLARATION, WEB3_NAME, WEB3_ORIGIN, WEB3_ROW_ID, WEB3_SCHEME } from '../../../builtin-web3/declaration.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { embeddedWeb3BundleHash } from '../../builtin-web3/embedded.js'

export const protocolsSource = (): readonly NewBuiltIn[] => {
  const bundleHash = embeddedWeb3BundleHash()
  return [{
    builtIn: true,
    id: WEB3_ROW_ID,
    type: 'protocol',
    key: WEB3_SCHEME,
    name: WEB3_NAME,
    hosted: { origin: WEB3_ORIGIN, declaration: WEB3_DECLARATION, declarationHash: declarationHashOf(WEB3_DECLARATION), ...(bundleHash === undefined ? {} : { bundleHash }) },
    installedAt: 0
  }]
}
