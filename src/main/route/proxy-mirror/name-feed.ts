// The facts a composed script is made from, read when it is: which top-level domains the table puts on the integration path and on
// the engine path, the path of every other name, the port of the name front, the suffixes the launch rules still map and the exact
// hosts a developer run maps to loopback. Nothing to compose with while the name front does not listen. Pure over the calls it is handed.

import type { NamePath } from '../../../protocols/name-router.js'
import type { NameRouting } from './name-routing.js'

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
  /** The exact hosts the launch rules map to loopback in a developer run; none in an ordinary one. */
  readonly developerHosts: () => readonly string[]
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
      developerHosts: deps.developerHosts()
    }
  }
}
