// What the verifier host is told of the name router: the sets of top-level domains on each path, in the config of a host that starts and in a
// `name-paths` message at every change while it runs.

import type { NameRouter } from '../../protocols/name-router.js'
import type { NamePaths, ToHost } from '../../protocols/verifier-host/protocol.js'

type Paths = Pick<NameRouter, 'integrationDomains' | 'engineDomains' | 'otherPath'>

export const namePathsOf = (router: Paths): NamePaths => ({ integration: router.integrationDomains(), engine: router.engineDomains(), other: router.otherPath() })

/** Tells the running host the new paths at each change of `router`; says nothing when none runs, whose next start is given them in its config. Returns how to stop. */
export function followNamePaths (router: Paths & Pick<NameRouter, 'onChange'>, send: (message: ToHost) => void): () => void {
  return router.onChange(() => { send({ type: 'name-paths', paths: namePathsOf(router) }) })
}
