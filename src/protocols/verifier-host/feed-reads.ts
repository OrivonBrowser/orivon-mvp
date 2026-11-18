// What the code of a principal reads of a Swarm feed through a standard code (`SWARM_0_3.feedGet`): the file of the content the feed's newest update
// names now, found as the address bar finds it for `bzz://<feed manifest>` (the same feed lookup, update signature and index floor) but never from an
// update kept for an earlier read: the mount has no partition, so it keeps nothing and follows the feed through the node each time. See DESIGN.md for why.

import { parseReference, referenceCid } from '../swarm/reference.js'
import type { CodeReply } from './protocol.js'
import type { HostRequest } from './protocol.js'
import { codeReadRefusal, pathRefusal, readFailure, readSignal, readSiteFile, refuse } from './code-reads.js'
import type { SiteSource } from './serve/sites.js'

type SwarmFeedGet = Extract<HostRequest, { kind: 'swarm-feed-get' }>

/** The file at `path` (the root when there is none) of the content the newest update of the feed `reference` is the manifest of names, held to `maxBytes`. */
export async function swarmFeedGet (request: SwarmFeedGet, sites: SiteSource, cancelled?: AbortSignal): Promise<CodeReply<{ readonly bytes: Uint8Array }>> {
  const refusal = codeReadRefusal(request.partition, request.maxBytes) ?? pathRefusal(request.path)
  if (refusal !== undefined) return refuse(refusal)
  const reference = parseReference(request.reference)
  if (reference === undefined) return refuse('the reference is not a Swarm reference')
  const signal = readSignal(cancelled)
  try {
    // Undefined partition: the mount keeps no update, no chunk and no mount, so the feed is looked up through the node for this read. It still takes its turn in the principal's share of mounts.
    const { site } = await sites.get(`${referenceCid(reference)}.bzz.orivon`, undefined, request.route, false, false, undefined, undefined, request.partition)
    // The newest update is the one thing this read is for: a manifest of a site, or one a source other than the browser's own node checked nothing of, is no feed.
    if (site.servedFrom?.checks !== 'verified' || !site.pointers.some((step) => step.step === 'swarm-feed')) return refuse('the reference is not the manifest of a feed')
    const read = await readSiteFile(site, request.path, request.maxBytes, signal)
    return read.ok ? { ok: true, bytes: read.bytes } : read
  } catch (error) {
    return readFailure(error, signal)
  }
}
