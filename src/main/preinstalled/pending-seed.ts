// The namespaces of the name resolvers the build lists, closed to the name router from its first table. The router is fed before the packets' pass begins and the install
// subsystem first tells the list of resolvers not added after it has read every packet's files, so a name asked in between would fall to the engine row of `*`, which is DNS.
// The list is made here instead, from what the build embedded for each packet (`listed.ts`) and the profile's record, before the router is fed; the install subsystem tells it again as each pass ends.
// A list that cannot be made never opens a namespace: the list in force stands, and with none every embedded namespace is closed, in the log and in the report.
// Tied to Electron through the subsystem list it sits in.
import { failureDetail, noteProblem } from '../diagnostics/problem-hook.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { PENDING_RESOLVERS } from '../verifier/pending-resolvers.js'
import type { PendingPacket, PendingResolvers } from '../verifier/pending-resolvers.js'
import { listedSites } from './listed.js'
import type { ListedSite } from './listed.js'
import { closedByBuild, resolverPacketsOf } from './pending.js'
import type { PacketsRegistry } from './pending.js'

/** The registry as the pre-install reads it: it cannot show a packet's row when a file cannot be used (a private run included, which reads the same files), when a row it keeps unread or past the cap may be the packet's, and when there is no registry at all. */
export const registryOf = (integrations: SubsystemContext['integrations']): PacketsRegistry => ({
  blocked: (origin) => integrations === undefined || integrations.unusableFiles().length > 0 || integrations.holdsUnreadable(origin),
  holds: (origin, namespace) => integrations?.entries().some((entry) => entry.type === 'name-resolution' && !entry.builtIn && entry.origin === origin && entry.key.toLowerCase() === namespace) === true
})

/**
 * What `read` lists, or when it fails the list in force (`kept`) or, with none, every namespace `packets` embed, closed: a list that cannot be made is never an empty one, which would hand each listed
 * namespace to DNS. The failure is written to the log and noted for the report (`preinstall-pending-unread`).
 */
export async function pendingOrKept (read: () => Promise<readonly PendingPacket[]>, packets: readonly ListedSite[], privateSession: boolean, kept: readonly PendingPacket[] | undefined): Promise<readonly PendingPacket[]> {
  try {
    return await read()
  } catch (error) {
    console.error('[preinstalled] the name resolvers this browser carries that are not added could not be listed; the names under their domains stay closed:', error)
    const detail = failureDetail(error)
    noteProblem({
      area: 'integration',
      code: 'preinstall-pending-unread',
      summary: kept === undefined
        ? 'The name resolvers this browser carries could not be listed, so every name under their domains stays closed until they can be.'
        : 'The name resolvers this browser carries that are not added could not be listed again, so the last list stands.',
      ...detail === undefined ? {} : { detail }
    })
    return kept ?? closedByBuild(packets, privateSession)
  }
}

/** `pendingOrKept` for the list of `resolvers`: its own list stands only once one was set; before then an empty list means nothing was said, so a failed read closes every embedded namespace. */
export async function pendingNow (resolvers: PendingResolvers, read: () => Promise<readonly PendingPacket[]>, packets: readonly ListedSite[], privateSession: boolean): Promise<readonly PendingPacket[]> {
  return await pendingOrKept(read, packets, privateSession, resolvers.listed() ? resolvers.packets() : undefined)
}

/** Tells `PENDING_RESOLVERS` which listed resolvers the record does not say were added, with each one's state, before any pass has run; a list that cannot be made closes every embedded namespace (`pendingOrKept`). */
export async function seedPendingResolvers (ctx: Pick<SubsystemContext, 'app' | 'privateSession' | 'integrations'>, packets: readonly ListedSite[] = listedSites().packets): Promise<void> {
  PENDING_RESOLVERS.set(await pendingOrKept(async () => await resolverPacketsOf(packets, ctx.app.getPath('userData'), ctx.privateSession, registryOf(ctx.integrations)).pending(), packets, ctx.privateSession, undefined))
}

export const pendingSeedSubsystem: Subsystem = {
  name: 'pending-resolvers-seed',
  afterReady: async (ctx) => {
    try {
      await seedPendingResolvers(ctx)
    } catch (error) {
      // The list and its closed fallback were both refused (a listener of the list failed): the install subsystem lists them again once it has read the packets.
      console.error('[preinstalled] the name resolvers this browser carries were not listed for the name router:', error)
    }
  }
}
