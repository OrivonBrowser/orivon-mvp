// The facts a composed script is made from, read when it is: which top-level domains the table puts on the integration path and on
// the engine path, the path of every other name, the port of the name front, and the suffixes the launch rules still map. Nothing to
// compose with while the name front does not listen. Pure over the calls it is handed.

import type { NamePath } from '../../../protocols/name-router.js'
import type { NameRouting } from './name-routing.js'

/**
 * The switch between today's routing for the names the launch rules map and the name front's. Off, a name under a launch-mapped suffix
 * stays `DIRECT` in the composed script, for the resolver rules to carry it to the verifier as before; on, it goes to the name front
 * like every other name on the integration path, which asks the outcome asker for an answer (so it is turned on once that is
 * registered, since until then the front answers every such host 503). The pending-name guard steps aside for a composed session
 * on the same switch. Provisional: it is removed with the launch map.
 */
export const LAUNCH_NAMES_ON_FRONT = false

/** What the feed reads of the name router. */
export interface RoutingTable {
  readonly integrationDomains: () => readonly string[]
  readonly engineDomains: () => readonly string[]
  readonly otherPath: () => NamePath
}

export interface NameFeedDeps {
  readonly router: RoutingTable
  /** The port the name front listens on, or undefined while it does not. */
  readonly frontPort: () => number | undefined
  /** The suffixes Chromium's launch rules map to the verifier. */
  readonly launchSuffixes: () => readonly string[]
  /** `LAUNCH_NAMES_ON_FRONT` when left out. Testing only. */
  readonly launchOnFront?: boolean
}

/** What a script is composed under now, or undefined when there is no front to send a name to. */
export function createNameFeed (deps: NameFeedDeps): () => NameRouting | undefined {
  return () => {
    const port = deps.frontPort()
    if (port === undefined) return undefined
    return {
      port,
      integration: deps.router.integrationDomains(),
      engine: deps.router.engineDomains(),
      other: deps.router.otherPath(),
      launchHeld: deps.launchSuffixes(),
      launchOnFront: deps.launchOnFront ?? LAUNCH_NAMES_ON_FRONT
    }
  }
}
