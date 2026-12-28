// What the Settings section says about the addresses the shell itself reads from: the facts it holds are read each time a view is drawn and put into words by `status-view.ts`.
// A light client is a package's integration, so its condition is its row's (Integrations, Available networks), never this view's.

import { DEFAULT_ENDPOINTS } from './endpoints.js'
import { lentEndpointRows } from './local-nodes.js'
import { lightClientView } from './status-view.js'
import type { LightClientView } from './status-view.js'
import { ethTestSeam } from './test-seam.js'

/** What the evidence of a name says while the verifier has nothing to tell of it in the tab: the verifier host's own condition, since no light client of the host decides it. */
export function hostConditionWords (hostDown: string | undefined): string {
  return hostDown === undefined ? 'The verifier has not loaded it in this tab yet.' : `The verifier is not running: ${hostDown}.`
}

export function createVerifierView (): () => LightClientView {
  return () => lightClientView({ endpoints: { dnsOverHttps: DEFAULT_ENDPOINTS.dnsOverHttps, lent: lentEndpointRows(ethTestSeam()) } })
}
