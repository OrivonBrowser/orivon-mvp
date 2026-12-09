// The addresses this computer published for a site: the IPNS name of each key it made, the folder each announced, and the manifest of each Swarm feed. A name's
// contenthash is compared with them, so a change that points a name at something this computer never published for the site can be told from one that does not.
import { encodeContenthash } from '../../protocols/ens/contenthash-encode.js'
import type { FeedKeys } from '../../packages/swarm/main/index.js'
import type { Announcer, AnnounceCall } from './announcer.js'

/** What lists them: the announcer's own list, and the feeds of the Swarm publisher when the build has one. */
export interface PublishedSources {
  readonly announcer: Pick<Announcer, 'publishedAddresses'>
  /** The feeds the browser made for a site on Swarm, when it publishes there. */
  readonly swarmFeeds?: Pick<FeedKeys, 'manifests'> | undefined
}

/** The addresses published for `call.caller`, as the sources spell them. A feed manifest is an address too: the name keeps pointing at it as the site publishes again. */
export function publishedAddresses ({ announcer, swarmFeeds }: PublishedSources): (call: AnnounceCall) => Promise<readonly string[]> {
  return async (call) => {
    const here = await announcer.publishedAddresses(call)
    const feeds = await swarmFeeds?.manifests(call.caller).catch(() => []) ?? []
    return [...here, ...feeds.map((reference) => `bzz://${reference}`)]
  }
}

/** The same addresses spelled as a contenthash spells them, which is how a call's new value is read; an address that is no contenthash is left out. */
export const spelledAsContenthash = (addresses: readonly string[]): string[] => addresses.flatMap((address) => {
  const encoded = encodeContenthash(address)
  return encoded.ok ? [encoded.address] : []
})
