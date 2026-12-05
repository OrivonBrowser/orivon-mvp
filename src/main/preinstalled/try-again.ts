// The person's Try again on a name resolver the build lists that is not added: it gives the packet a fresh run of tries and runs the pre-install of that one packet, the
// pre-install a start runs, so every check of the install stands and nothing is added that a start would refuse. One try at a packet at a time. No Electron.
import type { ListedSite } from './listed.js'
import type { ResolverPackets } from './pending.js'
import { originOf } from './snapshot.js'

export interface TryAgainDeps {
  readonly packets: ResolverPackets
  /** The packets the build lists. */
  readonly sites: readonly ListedSite[]
  /** The ordinary pre-install of the sites it is given: the one a start runs, whatever it says of each. */
  readonly run: (sites: readonly ListedSite[]) => Promise<unknown>
  /** Told after every try that ran, whether it added the packet or not, so what the router and the page read is the record's. */
  readonly ended: () => Promise<void>
}

/** How a try ended for the person's press: `done` once the pre-install ran (the record says whether it added the packet), `busy` while a try at the same packet is under way, `unknown` for an origin that is no packet the person may try again. */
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
    if (trying.has(origin)) return 'busy'
    trying.add(origin)
    try {
      await deps.packets.reopen(origin)
      await deps.run([site]).catch((error: unknown) => { console.error(`[preinstalled] the try at ${origin} the person asked for failed:`, error) })
      return 'done'
    } finally {
      trying.delete(origin)
      await deps.ended()
    }
  }
}
