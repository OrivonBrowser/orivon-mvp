// What it takes to start the host of the built-in THORChain node: the HostSpec an installed network node's host is started from, read from the same registry row
// (`../../../main/shipped-bundle/host-spec.ts`). The two differ where the files come from: the browser's own embedded bundle, pinned when the browser was built, in place of
// the pin the person accepted. The network is read the same way for both, from the record of what the person accepted.
import { hostProvides } from '../../../main/integration-host/installed-host-spec.js'
import type { FunctionsOf } from '../../../main/integration-host/installed-host-spec.js'
import { shippedHost } from '../../../main/shipped-bundle/host-spec.js'
import type { ShippedIntegration } from '../../../main/shipped-bundle/shipped.js'
import { THORCHAIN_ORIGIN, THORNODE_DECLARATION, THORNODE_ROW_ID } from '../integration/declaration.js'
import { embeddedThorchainBundle } from './embedded.js'

const THORNODE_LOG_NAME = 'builtin-thorchain'

/** The host of the built-in THORChain node. It answers the code of its declaration with the functions the browser names for it, and no AI agent switch bears on it. */
function thornodeHost (): ShippedIntegration {
  const host = shippedHost<FunctionsOf>({
    name: THORNODE_LOG_NAME,
    origin: THORCHAIN_ORIGIN,
    declarationId: THORNODE_DECLARATION.id,
    rowId: THORNODE_ROW_ID,
    type: 'network-node',
    bundle: embeddedThorchainBundle,
    agentsOn: () => false,
    provides: (declared, functionsOf) => hostProvides(declared, functionsOf)
  })
  return { name: THORNODE_LOG_NAME, rowId: THORNODE_ROW_ID, origin: THORCHAIN_ORIGIN, declaration: THORNODE_DECLARATION, principal: host.principal, spec: host.spec }
}

/** The built-in THORChain node, as the list of shipped integrations reads it. */
export const THORCHAIN_SHIPPED: readonly ShippedIntegration[] = [thornodeHost()]
