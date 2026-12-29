// Whether the page may ask the router for a port: the person's earlier choice of opening one, carried once. A profile of an earlier version holds the switch as a setting of the browser; the browser
// lends the value it holds, in the offer the page takes before its node starts (`import-offered.ts`), and the page keeps it in its own storage, so the setting is read no more. A setting the person never
// changed is no value to carry: the page then holds none, and a port may be asked for. The page asks the router only under the `tcp.router` grant, which is the person's word for this package and which they
// can take back on its page, so an earlier "off" is carried as a withdrawal of that grant: the page tells the browser once (`pending`, `delivered`, through the report of `report.ts`), asks nothing meanwhile,
// and from the moment the browser took it only the grant says, allowed again as it was withdrawn.
import { EARLIER_SETTING_KEYS } from '../node-settings-file.js'

/** The storage key the carried choice is kept under, and the two words it is kept as. */
export const ROUTER_CHOICE_KEY = 'ipfs-router-port'
export const ROUTER_PORT_ON = 'on'
export const ROUTER_PORT_OFF = 'off'

/** The part of `Storage` the choice uses. */
export type ChoiceStorage = Pick<Storage, 'getItem' | 'setItem'>

export interface OpenPortChoice {
  /** Reads the choice the page keeps. Resolves once the choice for this start is known. Never rejects. */
  readonly take: () => Promise<void>
  /**
   * Keeps the earlier choice the browser lent (the JSON text of its value under the key the earlier version wrote), unless the page already holds a choice. Only an "off" is kept: a switch that was on is what
   * the page holds anyway. False when the storage refused it, so the browser keeps its copy.
   */
  readonly takeEarlier: (offered: Readonly<Record<string, string>>) => boolean
  /** Whether the page may ask the router for a port now. Off until `take` has read the choice, and while an earlier "off" is owed to the browser. */
  readonly on: () => boolean
  /** Whether the earlier choice was off and the browser has not yet been told to withdraw the grant for it. */
  readonly pending: () => boolean
  /** The browser took the withdrawal: it is kept as done, and from now on only the grant says. */
  readonly delivered: () => void
}

export function createOpenPortChoice ({ storage, log = () => {} }: { readonly storage: ChoiceStorage, readonly log?: (line: string) => void }): OpenPortChoice {
  let allowed = false
  let owed = false
  return {
    take: async () => {
      try {
        const kept = storage.getItem(ROUTER_CHOICE_KEY)
        allowed = kept !== ROUTER_PORT_OFF
        owed = kept === ROUTER_PORT_OFF
      } catch {
        // A page that cannot read what it kept asks no router for a port at this start: an earlier "off" may be what it holds.
        allowed = false
      }
    },
    takeEarlier: (offered) => {
      const text = offered[EARLIER_SETTING_KEYS.openPort]
      if (text !== 'false') return true
      try {
        const kept = storage.getItem(ROUTER_CHOICE_KEY)
        if (kept === ROUTER_PORT_ON || kept === ROUTER_PORT_OFF) return true
        storage.setItem(ROUTER_CHOICE_KEY, ROUTER_PORT_OFF)
      } catch {
        return false
      }
      log('[ipfs-node] the earlier choice of opening a port is carried: off, as a withdrawal of the router grant')
      return true
    },
    on: () => allowed,
    pending: () => owed,
    delivered: () => {
      if (!owed) return
      try {
        storage.setItem(ROUTER_CHOICE_KEY, ROUTER_PORT_ON)
      } catch {
        return
      }
      owed = false
      allowed = true
    }
  }
}
