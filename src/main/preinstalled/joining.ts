// What a lookup of the Web3 Score providers waits for while the pre-install is trying to add one. A provider a packet carries joins the profile when the pre-install's try of that packet
// ends (the pass before the first window, or a background round that tries again what a pass left refused for a passing reason), and a lookup that reads the registry's providers
// while such a try is in hand would count none of it. So the lookup waits for the try, once and for at most `JOIN_WAIT_MS`, and reads the providers afterwards; a provider that does not join
// leaves the lookup with the providers it had, so a site it could not score stays unscored and is asked. The waits between rounds are never waited for. No Electron.
import type { Joined } from '../integrations/builtins/scores.js'
import type { Holds } from './holds.js'

/** The longest a lookup waits for a try of a provider's packet that is in hand: the packet's own check has `ANSWER_MS` (15 s) to read the provider and the add follows it. Provisional. */
export const JOIN_WAIT_MS = 12_000

/**
 * `providers` are the origins of the packets that carry a Web3 Score provider (`ListedReading.providers`), as a promise since the packets' files are read once. A wait that ran to its bound
 * is not made again for the try it waited for (`Holds.taken` tells one try from the next): the lookups that follow read the providers as they are, so a provider that stays silent costs
 * one wait for a try and not one for each lookup.
 */
export function createJoined (deps: { readonly holds: Holds, readonly providers: () => Promise<readonly string[]>, readonly waitMs?: number }): Joined {
  const waitMs = deps.waitMs ?? JOIN_WAIT_MS
  /** What `Holds.taken` summed to for the try a wait gave up on. */
  let spent: number | undefined
  return async () => {
    try {
      const origins = await deps.providers()
      if (!origins.some((origin) => deps.holds.holds(origin))) return
      const stamp = origins.reduce((sum, origin) => sum + deps.holds.taken(origin), 0)
      if (spent === stamp) return
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<false>((resolve) => { timer = setTimeout(() => { resolve(false) }, waitMs) })
      const free = deps.holds.free(origins).then(() => true)
      try {
        if (!await Promise.race([free, late])) {
          spent = stamp
          // The report's log shows it: a first lookup that went on without a provider is told apart from one that was never asked about it. No origin, name or address is in the line.
          console.warn(`[preinstalled] a lookup of the score providers went on after ${String(Math.round(waitMs / 100) / 10)} s without the packet that carries one, whose try was still in hand`)
        }
      } finally {
        clearTimeout(timer)
      }
    } catch (error) {
      console.warn(`[preinstalled] a lookup of the score providers did not wait for the packets that carry one: ${String(error)}`)
    }
  }
}
