// What an internet name on the integration path (one a resolver the person put above the engine answers, such as `*` or `.com`) is for a connection Orivon dials itself (a read of
// a site, an integration's or an app's socket): the name chain says, as it says to a front, and the address checks judge what it gives. A name outside the internet's own is the verifier's and is not asked here.

import { ADDRESSES } from '../../protocols/address.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import { INTEGRATION_HOST_NOT_LOOKED_UP, isIntegrationHost } from '../../protocols/integration-path-host.js'
import { askNameOutcome } from '../verifier/name-outcome-asker.js'

/** How long the chain may take to answer for one name here: a read waits no longer than a connection's own wait for it. */
export const PATH_ANSWER_WAIT_MS = 30_000

/** What stands before a row's id in the principal of its integration (`IntegrationEntry`). */
const INTEGRATION = 'integration:'

/**
 * The addresses the chain answers for an internet name on the integration path; undefined when this computer looks `host` up as any other (it is off the path, or the chain
 * ends at the built-in engine, which dials it by name). `asker` is the principal the connection is for: the connection of a name resolver, or of an integration it reads through, is the
 * engine's, never put to the chain, since the chain would ask that resolver for the name of the server it needs to answer. Throws for a name the chain answers any other way (the verifier's content, no answer) and for a name outside the internet's own.
 */
export async function pathAnswer (host: string, asker?: string): Promise<readonly string[] | undefined> {
  if (!isIntegrationHost(host)) return undefined
  if (ADDRESSES.namesOfTheVerifier(host)) throw new Error(INTEGRATION_HOST_NOT_LOOKED_UP)
  if (asker?.startsWith(INTEGRATION) === true && NAME_ROUTER.asksWithEngine(host, asker.slice(INTEGRATION.length))) return undefined
  const outcome = await askNameOutcome(host, undefined, AbortSignal.timeout(PATH_ANSWER_WAIT_MS))
  if (outcome.kind === 'engine') return undefined
  if (outcome.kind === 'address') return outcome.addresses
  throw new Error(INTEGRATION_HOST_NOT_LOOKED_UP)
}

/** Whether `host` is an internet name the chain decides, so a read of it is checked as any other site's and never taken as the verifier's. */
export function isInternetNameOnPath (host: string): boolean {
  return isIntegrationHost(host) && !ADDRESSES.namesOfTheVerifier(host)
}
