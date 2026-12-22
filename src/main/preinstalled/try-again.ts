// The person's Try again on a name resolver the build lists that is not added: it gives the packet a fresh run of tries and runs the pre-install of that one packet with every check an
// install makes, test hosts included: more than a start's own passes make of a package the build carries, which start none. One try at a packet at a time. No Electron.
import type { Holds } from './holds.js'
import type { ListedSite } from './listed.js'
import type { ResolverPackets } from './pending.js'
import { originOf } from '../integrations/install-entry-points.js'

export interface TryAgainDeps {
  readonly packets: ResolverPackets
  /** The packets the build lists. */
  readonly sites: readonly ListedSite[]
  /** The pre-install of the sites it is given, held to every check an install makes, test hosts included (the way that starts none for a package the build carries is asked only by a start's own passes). */
  readonly run: (sites: readonly ListedSite[]) => Promise<unknown>
  /** Told after every try that ran, whether it added the packet or not, so what the router and the page read is the record's. */
  readonly ended: () => Promise<void>
  /** The sites the passes of this run have in hand (`holds.ts`): a press for one of them is `busy` until the pass lets it go. */
  readonly holds?: Holds
}

/** How a try ended for the person's press: `done` once the pre-install ran (the record says whether it added the packet), `busy` while a try at the same packet, or a pass that lists it, is under way, `unknown` for an origin that is no packet the person may try again. */
export type TryAgainResult = 'done' | 'busy' | 'unknown'

export function createTryAgain (deps: TryAgainDeps): (origin: string) => Promise<TryAgainResult> {
  const trying = new Set<string>()
  return async (origin) => {
    const site = deps.sites.find((each) => {
      try {
        return originOf(each.site) === origin
      } catch {
        return false
      }
    })
    if (site === undefined || !await deps.packets.canTryAgain(origin)) return 'unknown'
    if (trying.has(origin) || deps.holds?.holds(origin) === true) return 'busy'
    trying.add(origin)
    // Held from here, so a pass that begins while the press reopens the packet finds it taken as well.
    const leave = deps.holds?.enter([origin])
    try {
      await deps.packets.reopen(origin)
      await deps.run([site]).catch((error: unknown) => { console.error(`[preinstalled] the try at ${origin} the person asked for failed:`, error) })
      return 'done'
    } finally {
      leave?.()
      trying.delete(origin)
      await deps.ended()
    }
  }
}
