// What it takes to start the host of the built-in web3:// integration: the HostSpec an installed protocol's host is started from, read from the
// same registry row. The two differ where the files come from: the browser's own embedded bundle, pinned when the browser was built, in place of
// the pin the person accepted. The network is read the same way for both, from the record of what the person accepted.
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { WEB3_DECLARATION_ID, WEB3_ORIGIN, WEB3_ROW_ID } from '../integration/declaration.js'
import { allowedInPrivateWindows, runsHost } from '../../../integrations/registry-model.js'
import { entryCanonicalPath } from '../../../loader/fetch/bundle.js'
import type { HostSource } from '../../../main/integration-host/host-handler.js'
import type { HostSpec } from '../../../main/integration-host/host-pool.js'
import { hostProvides } from '../../../main/integration-host/installed-host-spec.js'
import type { FunctionsOf } from '../../../main/integration-host/installed-host-spec.js'
import { hostEgress } from '../../../main/integrations/egress-grant.js'
import type { IntegrationsService } from '../../../main/integrations/integrations-service.js'
import { embeddedStorage } from '../../../main/shipped-bundle/storage.js'
import { embeddedWeb3Bundle } from './embedded.js'

/** The principal of the built-in web3:// integration: the one the browser's own files hold, since no site can be published at the origin it is built from. */
export const WEB3_PRINCIPAL: Principal = integrationPrincipal(WEB3_ORIGIN, WEB3_DECLARATION_ID) as Principal

let held: HostSource | undefined

/** The files of the built-in web3:// integration, as the host of a session serves them. Throws when the build carries none. */
export function web3HostSource (): HostSource {
  if (held === undefined) {
    const bundle = embeddedWeb3Bundle()
    held = { storage: embeddedStorage(bundle), bundleHash: bundle.bundleHash }
  }
  return held
}

/**
 * The spec of the built-in web3:// host, or null when `principal` is not its principal, its row lets no host run (`runsHost`), the row does not carry
 * the declaration the browser ships, or the build has no files for it.
 */
export function builtinWeb3Spec (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, principal: Principal, functionsOf: FunctionsOf, source: () => HostSource = web3HostSource, log: (message: string) => void = () => {}): HostSpec | null {
  if (principal !== WEB3_PRINCIPAL) return null
  const row = integrations.entries().find((entry) => entry.builtIn && entry.id === WEB3_ROW_ID && entry.principal === principal)
  const declaration = row?.declaration
  if (row === undefined || declaration?.type !== 'protocol' || row.origin !== WEB3_ORIGIN || !runsHost(row, false)) return null
  const path = entryCanonicalPath(WEB3_ORIGIN, declaration.entry ?? '')
  if (path === null) return null
  try {
    return {
      principal,
      origin: WEB3_ORIGIN,
      declarationId: declaration.id,
      kind: 'installed',
      allowedInPrivate: allowedInPrivateWindows(row),
      background: false,
      ...hostEgress(integrations, principal),
      provides: hostProvides(declaration, functionsOf),
      tunnel: false,
      entryUrl: `${WEB3_ORIGIN}${path}`,
      source: source()
    }
  } catch (error) {
    log(`[builtin-web3] its host cannot start: ${String(error)}`)
    return null
  }
}
