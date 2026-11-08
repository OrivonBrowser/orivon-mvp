// What the verifier fixes before Electron is ready, because Chromium reads it once at launch: the namespaces installed
// resolvers claim, learned into the address table, and `--host-resolver-rules` composed from every host a protocol serves.
// A namespace installed after this runs is mapped from the next launch, never this one.

import type { App } from 'electron'
import { bundledRevocations } from '../integrations/bundled-revocations.js'
import { readInstalledNamespacesBeforeReady } from '../integrations/registry-store.js'
import { revocationsInForce } from '../integrations/revocation-store.js'
import { devEthNames } from '../dev/eth-resolver.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../protocols/installed-names.js'
import type { ProtocolAddresses } from '../../protocols/address.js'
import { loopbackPort } from './loopback-port.js'
import { answerNamesHere } from './resolver-rules.js'

/** Where the other launch inputs come from; each defaults to what the running browser uses. */
export interface LaunchRuleInputs {
  readonly addresses?: ProtocolAddresses
  readonly port?: () => number
  /** The environment a proxy of the environment is read from; the process's own by default. */
  readonly env?: Record<string, string | undefined>
}

/**
 * Learns the namespaces of the profile's installed resolvers (a private session reads the copies already in its folder),
 * then sets the resolver rules (and keeps a proxy of the environment from these names) and the developer names' secure origins. Called once, before ready.
 */
export function setLaunchRules (app: Pick<App, 'getPath' | 'commandLine'>, inputs: LaunchRuleInputs = {}): void {
  const addresses = inputs.addresses ?? BUILTIN_ADDRESSES
  const userData = app.getPath('userData')
  const log = (message: string): void => { console.warn(message) }
  const learned = readInstalledNamespacesBeforeReady(userData, revocationsInForce(userData, bundledRevocations(), log), log)
  if (learned.length > 0) log(`[integrations] namespaces routed at launch: ${learned.join(', ')}`)
  addresses.learnNamespaces(installedNamesDescriptor(learned))
  const dev = devEthNames()
  answerNamesHere(app.commandLine, inputs.env ?? process.env, { devClauses: dev.rules, port: (inputs.port ?? loopbackPort)(), suffixes: addresses.routedSuffixes() })
  if (dev.secureOrigins !== '') app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', dev.secureOrigins)
}
