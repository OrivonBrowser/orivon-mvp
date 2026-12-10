// What core's announcer alone knows of publishing, as the node's page takes it from the values its host is lent (`../node-report.ts`): whether the node holds something it announces, and each yes the person
// gave to publishing. The publish port (`publish-port.ts`) asks the router for its port only for a node that holds something or just heard a yes, so until the browser has said either, no port is asked for.
// A yes counts only when it arrives after the page first read the count: one from before the page looked (it was started again, or opened late) is not one it was told of, so it never opens a port on its own.
// A word that could not be read changes nothing. Durable: no clock and no browser in it.
import { toldOfValues } from '../node-report.js'

type Values = Readonly<Record<string, string>> | undefined

export interface ToldOfPublishing {
  /** Whether the browser says the node holds something it announces. False until it has said so. */
  readonly held: () => boolean
  /** Whether the node holds something it announces or names, as this page knows it, or as the browser says: the node is held awake while it does. */
  readonly holds: () => boolean
  /** What this page knows of what the node holds now (`publishing`'s roots and names, and the names sites keep); true when what `holds` says changed. */
  readonly hold: (now: boolean) => boolean
  /** Takes the held word of the values; true when it changed. */
  readonly takeHeld: (values: Values) => boolean
  /** Takes the count of yeses of the values; true when it grew since the last look, never at the first one. */
  readonly takeYes: (values: Values) => boolean
}

export function createToldOfPublishing (): ToldOfPublishing {
  let held = false
  let own = false
  /** The count the last look read, none before the first. */
  let yes: number | undefined
  return {
    held: () => held || own,
    holds: () => held || own,
    hold: (now) => {
      const before = held || own
      own = now
      return (held || own) !== before
    },
    takeHeld: (values) => {
      if (values === undefined) return false
      const now = toldOfValues(values).held
      const moved = now !== held
      held = now
      return moved
    },
    takeYes: (values) => {
      if (values === undefined) return false
      const count = toldOfValues(values).yes
      const before = yes
      yes = count
      return before !== undefined && count > before
    }
  }
}
