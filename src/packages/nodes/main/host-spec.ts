// What it takes to start the host of each built-in network node: the HostSpec an installed network node's host is started from, read from the same registry row
// (`../../../main/shipped-bundle/host-spec.ts`). The two differ where the files come from: the browser's own embedded bundle, pinned when the browser was built, in place of
// the pin the person accepted. The network is read the same way for both, from the record of what the person accepted.
import { hostProvides } from '../../../main/integration-host/installed-host-spec.js'
import type { FunctionsOf } from '../../../main/integration-host/installed-host-spec.js'
import { shippedHost } from '../../../main/shipped-bundle/host-spec.js'
import type { ShippedIntegration } from '../../../main/shipped-bundle/shipped.js'
import { BITCOIN_DECLARATION, BITCOIN_ROW_ID, NODES_ORIGIN, PRICES_DECLARATION, PRICES_ROW_ID } from '../integration/declaration.js'
import { embeddedNodesBundle } from './embedded.js'

const BITCOIN_LOG_NAME = 'builtin-nodes-bitcoin'
const PRICES_LOG_NAME = 'builtin-nodes-prices'

/** The host of one of the built-in network nodes. It answers the codes of its declaration with the functions the browser names for them, and no AI agent switch bears on it. */
function nodeHost (name: string, rowId: string, declaration: ShippedIntegration['declaration']): ShippedIntegration {
  const host = shippedHost<FunctionsOf>({
    name,
    origin: NODES_ORIGIN,
    declarationId: declaration.id,
    rowId,
    type: 'network-node',
    bundle: embeddedNodesBundle,
    agentsOn: () => false,
    provides: (declared, functionsOf) => hostProvides(declared, functionsOf)
  })
  return { name, rowId, origin: NODES_ORIGIN, declaration, principal: host.principal, spec: host.spec }
}

/** The built-in Bitcoin node and the built-in prices node, as the list of shipped integrations reads them. */
export const NODES_SHIPPED: readonly ShippedIntegration[] = [
  nodeHost(BITCOIN_LOG_NAME, BITCOIN_ROW_ID, BITCOIN_DECLARATION),
  nodeHost(PRICES_LOG_NAME, PRICES_ROW_ID, PRICES_DECLARATION)
]
