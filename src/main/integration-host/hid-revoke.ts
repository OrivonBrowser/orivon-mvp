// What taking an Account's device or camera grant away does to what the grant opened. A device the host or the panel already holds open stays
// usable after the handler starts answering no (the handler is asked when a device is listed or opened, not on each report), and a camera
// already running keeps running, so the ends are the page's own: the panel is closed and the host leaves, and a later start finds no
// device approved. One revocation reads one grant: `holding` names who has it. No Electron.
import type { Principal } from '../../broker/policy/principal.js'

export interface HidRevocationDeps {
  /** The integrations that hold the grant now. */
  readonly holding: () => Iterable<Principal>
  /** Ends what `principal` has open: its panels, and its host, whose session keeps what it stored. Never throws. */
  readonly end: (principal: Principal) => void
}

export interface HidRevocation {
  /** Reads the grants now: ends every integration that held its device grant at the last call and holds it no longer. Call it on every change of the rows or the records. */
  readonly settle: () => void
}

export function createHidRevocation (deps: HidRevocationDeps): HidRevocation {
  let held = new Set<Principal>(deps.holding())
  return {
    settle () {
      const now = new Set<Principal>(deps.holding())
      for (const principal of held) if (!now.has(principal)) deps.end(principal)
      held = now
    }
  }
}
