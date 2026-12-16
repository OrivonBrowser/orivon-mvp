// What a lookup of the Web3 Score providers waits for while the pre-install is trying to add one. A provider a packet carries joins the profile when the pre-install's try of that packet
// ends (in the pass before the first window, or in a background round that tries again what a pass left refused for a passing reason), and a lookup that reads the registry's providers
// while such a try is in hand counts none of it. So the lookup waits for that one try, for at most `JOIN_WAIT_MS` counted from the first lookup that waited, and reads the providers afterwards; a
// provider that does not join leaves the lookup with the providers it had, so a site it could not score stays unscored and is asked. Only a try of the packet is waited for: not the sites
// around it in a pass, and never the waits between rounds. No Electron.
import type { Joined } from '../integrations/builtins/scores.js'
import type { Holds } from './holds.js'

/**
 * The longest a lookup waits for a try of a provider's packet that is in hand, counted from the first lookup of the try that waited. A try whose check hangs lasts longer (the packet's own check has
 * `ANSWER_MS`, 15 s, to read the provider, and the add follows it): its lookups go on without it. Provisional: a try that is refused in a test launch ends in about 85 ms, and a try that adds a
 * provider read over the network has not been measured, so the bound rests on no measured time.
 */
export const JOIN_WAIT_MS = 12_000

/**
 * `providers` are the origins of the packets that carry a Web3 Score provider (`ListedReading.providers`), as a promise since the packets' files are read once; `holds` takes a site for one try
 * of it (`PreinstallDeps.trying`). Every lookup that begins during a try is held to the one deadline the first of them started (`Holds.taken` tells one try from the next), so a lookup that begins
 * late waits no longer than the first and a provider that stays silent costs one wait and one line in the log for a try.
 */
export function createJoined (deps: { readonly holds: Holds, readonly providers: () => Promise<readonly string[]>, readonly waitMs?: number, readonly now?: () => number }): Joined {
  const waitMs = deps.waitMs ?? JOIN_WAIT_MS
  const now = deps.now ?? Date.now
  /** The deadline of the try (what `Holds.taken` summed to for it) that the first waiting lookup began, and whether it ran out. */
  let deadline: { readonly stamp: number, readonly until: number, ran: boolean } | undefined
  return async () => {
    try {
      const origins = await deps.providers()
      if (!origins.some((origin) => deps.holds.holds(origin))) return
      const stamp = origins.reduce((sum, origin) => sum + deps.holds.taken(origin), 0)
      if (deadline?.stamp !== stamp) deadline = { stamp, until: now() + waitMs, ran: false }
      const mine = deadline
      const left = mine.until - now()
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<false>((resolve) => { timer = setTimeout(() => { resolve(false) }, Math.max(0, left)) })
      const free = deps.holds.free(origins).then(() => true)
      try {
        if (!await Promise.race([free, late]) && !mine.ran) {
          mine.ran = true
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
