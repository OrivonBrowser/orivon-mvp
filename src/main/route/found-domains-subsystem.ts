// Opens the record of found domains (`found-domains-service.ts`) before the name router is fed, which reads it, and keeps it for the callers that come later: the
// settings, once read, tell it the proxy's address (`../index.ts`), and a test build's seam reads it. Must be listed after integrationsSubsystem, which it reads for
// the tunnel integrations that are installed and the names a resolver claims, and before nameRouterSubsystem, which feeds the router from it. Tied to Electron through
// the subsystem list it sits in, and `userData`.

import { join } from 'node:path'
import { installFoundDomainsSeam } from '../dev/dev-found-domains.js'
import type { Subsystem } from '../registry.js'
import { createFoundDomains } from './found-domains-service.js'
import type { FoundDomainsService } from './found-domains-service.js'
import { FOUND_DOMAINS_FILE, FoundDomainsStore } from './found-domains-store.js'

let installed: FoundDomainsService | undefined

/** The record the browser holds, once its subsystem has started; undefined before that, and in a unit test. */
export function foundDomains (): FoundDomainsService | undefined {
  return installed
}

export const foundDomainsSubsystem: Subsystem = {
  name: 'found-domains',
  afterReady: (ctx) => {
    // A private session keeps nothing after it ends, so its record is in memory only.
    const store = new FoundDomainsStore(ctx.privateSession ? undefined : join(ctx.app.getPath('userData'), FOUND_DOMAINS_FILE))
    installed = createFoundDomains({ store, integrations: ctx.integrations })
    installFoundDomainsSeam(installed)
  },
  beforeQuit: async () => {
    installed?.stop()
    installed = undefined
  }
}
