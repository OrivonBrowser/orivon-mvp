// What the verifier fixes before Electron is ready, because Chromium reads it once at launch: the namespaces mapped into
// the address table (every installed resolver's, whatever its state, and the release's known list) and
// `--host-resolver-rules` composed from every host a protocol serves. A resolver added for one of them works at once. A
// namespace outside the map is mapped from the next launch, never this one; until then it is only claimed
// (`ProtocolAddresses.claimNamespaces`, from `verifier-subsystem.ts`).

import type { App } from 'electron'
import { bundledRevocations } from '../integrations/bundled-revocations.js'
import { readInstalledNamespacesBeforeReady } from '../integrations/registry-store.js'
import { revocationsInForce } from '../integrations/revocation-store.js'
import { devEthNames } from '../dev/eth-resolver.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../protocols/installed-names.js'
import { KNOWN_NAMESPACES } from '../../protocols/known-namespaces.js'
import type { ProtocolAddresses } from '../../protocols/address.js'
import { loopbackPort } from './loopback-port.js'
import { testKnownNamespaces } from './namespace-test-seam.js'
import { answerNamesHere } from './resolver-rules.js'

/** Where the other launch inputs come from; each defaults to what the running browser uses. */
export interface LaunchRuleInputs {
  readonly addresses?: ProtocolAddresses
  readonly port?: () => number
  /** The environment a proxy named there is exempted from carrying these names in; the process's own by default. */
  readonly env?: Record<string, string | undefined>
  /** The namespaces a test build was asked to map besides the known list; none in an ordinary build. */
  readonly testNamespaces?: () => readonly string[]
}

/**
 * Maps the known namespaces, the ones a test build names and those of the profile's installed resolvers in any state but
 * revoked (a private session reads the copies already in its folder), then sets the resolver rules and the developer
 * names' secure origins. Called once, before ready.
 */
export function setLaunchRules (app: Pick<App, 'getPath' | 'commandLine'>, inputs: LaunchRuleInputs = {}): void {
  const addresses = inputs.addresses ?? BUILTIN_ADDRESSES
  const userData = app.getPath('userData')
  const log = (message: string): void => { console.warn(message) }
  const installed = readInstalledNamespacesBeforeReady(userData, revocationsInForce(userData, bundledRevocations(), log), log)
  const mapped = [...new Set([...KNOWN_NAMESPACES, ...(inputs.testNamespaces ?? testKnownNamespaces)(), ...installed])]
  log(`[integrations] namespaces routed at launch: ${mapped.join(', ')} (${String(installed.length)} from installed resolvers)`)
  addresses.mapNamespaces(installedNamesDescriptor(mapped))
  const dev = devEthNames()
  answerNamesHere(app.commandLine, inputs.env ?? process.env, { devClauses: dev.rules, port: (inputs.port ?? loopbackPort)(), suffixes: addresses.routedSuffixes() })
  if (dev.secureOrigins !== '') app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', dev.secureOrigins)
}
