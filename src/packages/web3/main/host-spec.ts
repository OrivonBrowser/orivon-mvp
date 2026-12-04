// What it takes to start the host of the built-in web3:// integration: the HostSpec an installed protocol's host is started from, read from the
// same registry row (`../../../main/shipped-bundle/host-spec.ts`). The two differ where the files come from: the browser's own embedded bundle, pinned when the
// browser was built, in place of the pin the person accepted. The network is read the same way for both, from the record of what the person accepted.
import { hostProvides } from '../../../main/integration-host/installed-host-spec.js'
import type { FunctionsOf } from '../../../main/integration-host/installed-host-spec.js'
import { shippedHost } from '../../../main/shipped-bundle/host-spec.js'
import type { ShippedIntegration } from '../../../main/shipped-bundle/shipped.js'
import { WEB3_DECLARATION, WEB3_DECLARATION_ID, WEB3_ORIGIN, WEB3_ROW_ID } from '../integration/declaration.js'
import { embeddedWeb3Bundle } from './embedded.js'

const WEB3_LOG_NAME = 'builtin-web3'

/** The host of the built-in web3:// integration. It answers the protocol code with the functions the browser names for it, and no AI agent switch bears on it. */
const web3Host = shippedHost<FunctionsOf>({
  name: WEB3_LOG_NAME,
  origin: WEB3_ORIGIN,
  declarationId: WEB3_DECLARATION_ID,
  rowId: WEB3_ROW_ID,
  type: 'protocol',
  bundle: embeddedWeb3Bundle,
  agentsOn: () => false,
  provides: (declaration, functionsOf) => hostProvides(declaration, functionsOf)
})

/** The principal of the built-in web3:// integration: the one the browser's own files hold, since no site can be published at the origin it is built from. */
export const WEB3_PRINCIPAL = web3Host.principal

/** The files of the built-in web3:// integration, as the host of a session serves them. Throws when the build carries none. */
export const web3HostSource = web3Host.source

/**
 * The spec of the built-in web3:// host, or null when `principal` is not its principal, its row lets no host run (`runsHost`), the row does not carry
 * the declaration the browser ships, or the build has no files for it.
 */
export const builtinWeb3Spec = web3Host.spec

/** The built-in web3:// integration as the list of shipped integrations reads it: its host, and what its record holds. */
export const WEB3_SHIPPED: ShippedIntegration = { name: WEB3_LOG_NAME, rowId: WEB3_ROW_ID, origin: WEB3_ORIGIN, declaration: WEB3_DECLARATION, principal: WEB3_PRINCIPAL, spec: builtinWeb3Spec }
