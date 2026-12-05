// The namespaces of the name resolvers the build lists, closed to the name router from its first table. The router is fed before the packets' pass begins and the install
// subsystem first tells the list of resolvers not added after it has read every packet's files, so a name asked in between would fall to the engine row of `*`, which is DNS.
// The list is made here instead, from what the build embedded for each packet (`listed.ts`) and the profile's record, before the router is fed; the install subsystem tells it again as each pass ends.
// Tied to Electron through the subsystem list it sits in.
import type { Subsystem, SubsystemContext } from '../registry.js'
import { PENDING_RESOLVERS } from '../verifier/pending-resolvers.js'
import { listedSites } from './listed.js'
import type { ListedSite } from './listed.js'
import { resolverPacketsOf } from './pending.js'
import type { PacketsRegistry } from './pending.js'

/** The registry as the pre-install reads it: it cannot show a packet's row when a file is blocked, when a row it keeps unread or past the cap may be the packet's, and when there is no registry at all. */
export const registryOf = (integrations: SubsystemContext['integrations']): PacketsRegistry => ({
  blocked: (origin) => integrations === undefined || integrations.blockedFiles().length > 0 || integrations.holdsUnreadable(origin),
  holds: (origin, namespace) => integrations?.entries().some((entry) => entry.type === 'name-resolution' && !entry.builtIn && entry.origin === origin && entry.key.toLowerCase() === namespace) === true
})

/** Tells `PENDING_RESOLVERS` which listed resolvers the record does not say were added, with each one's state, before any pass has run. */
export async function seedPendingResolvers (ctx: Pick<SubsystemContext, 'app' | 'privateSession' | 'integrations'>, packets: readonly ListedSite[] = listedSites().packets): Promise<void> {
  PENDING_RESOLVERS.set(await resolverPacketsOf(packets, ctx.app.getPath('userData'), ctx.privateSession, registryOf(ctx.integrations)).pending())
}

export const pendingSeedSubsystem: Subsystem = {
  name: 'pending-resolvers-seed',
  afterReady: async (ctx) => {
    try {
      await seedPendingResolvers(ctx)
    } catch (error) {
      // The install subsystem lists them again once it has read the packets; until then this start is as open as one that never listed any.
      console.error('[preinstalled] the name resolvers this browser carries were not listed for the name router:', error)
    }
  }
}
