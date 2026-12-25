// A real Resolver (policy/connect.ts's own injected-dependency shape) over
// Electron's net.resolveHost -- Chromium's OWN resolver, the SAME one
// electron/fetch.ts's net.fetch call actually consults to connect (both run
// under the default session: net.fetch never specifies one, and
// net.resolveHost's own doc says it resolves "using the default session").
//
// WHY THIS, NOT node-adapters.ts's resolveHost. That function is
// node:dns/promises-based -- correct for the BROKER's outbound tcp.connect,
// which dials with real node:net sockets (also node:dns-resolved, so guard
// and dial agree there). The loader's install-origin guard is checking
// something different: what a Chromium-mediated fetch will do. Backing the
// guard with node:dns instead of Chromium's own resolver would let the
// guard and the real fetch disagree about what a hostname resolves to -- a
// correct guard answering a question the real request never asks. This
// resolver and electron/fetch.ts's own immediate pre-fetch re-check (see
// its comment) now both go through the identical resolver/cache; the two
// Resolver implementations differ because the two things they validate
// genuinely differ (a raw socket dial vs. what a browser-grade fetch does),
// not because Rule 3 was skipped.

import type { FarEndResolver } from '../fetch/install-origin.js'
import { FOUND_NAME_REFUSED, isFoundName } from '../../main/route/found-names.js'
import { ownRouteFor } from '../../main/route/own-requests.js'
import { relayLookup } from '../../main/route/name-relay/pinned-endpoint.js'
import { refuseIntegrationHost } from '../../protocols/integration-path-host.js'
import { pathAnswer } from '../../main/route/path-answer.js'

async function lookUpHere (host: string): Promise<string[]> {
  // A name under a found domain is looked up by its carrier alone: neither Chromium's resolver nor the relay's lookup is asked for it (through a tunnel the far end resolves it, and this is never called).
  if (isFoundName(host)) throw new Error(FOUND_NAME_REFUSED)
  const relay = relayLookup()
  if (relay !== undefined) return [...await relay(host, `https://${host}/`)]
  // Dynamically imported: outside a real Electron process (i.e. under
  // vitest), `electron`'s entry point is a path STRING, and a top-level
  // import would silently bind `undefined` rather than throw -- same
  // reasoning as electron/fetch.ts.
  const { net } = await import('electron')
  const resolved = await net.resolveHost(host)
  return resolved.endpoints.map((endpoint) => endpoint.address)
}

const atFarEnd = (origin: string): boolean => ownRouteFor(origin) === 'tunnel'

/**
 * Through the tunnel the far end resolves a name, so the install guard resolves none here (`atFarEnd`). While the name relay runs
 * the fetch that follows is carried by the relay, which looks the name up through the proxy: the guard asks that lookup, never
 * this computer's resolver, and judges the addresses the relay dials.
 */
export const electronResolveHost: FarEndResolver = Object.assign(async (host: string): Promise<string[]> => {
  // A name on the integration path is dialled by a front, which judges its addresses: neither this computer's resolver nor the relay's lookup is asked for it.
  refuseIntegrationHost(host)
  return await lookUpHere(host)
}, { atFarEnd })

/**
 * The resolver of the reads the browser makes of a site (its manifest, its bundle, an update, an integration's files): like `electronResolveHost`, except that an internet name a resolver
 * above the engine answers is judged by what the name chain says for it (`path-answer.ts`), so that such a resolver does not stop apps being installed and updated.
 */
export const electronResolveSite: FarEndResolver = Object.assign(async (host: string): Promise<string[]> => {
  const answered = await pathAnswer(host)
  return answered === undefined ? await lookUpHere(host) : [...answered]
}, { atFarEnd })
