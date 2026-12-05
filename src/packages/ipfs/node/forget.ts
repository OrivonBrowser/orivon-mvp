// What the node's page lets go of for a space the browser retired (`OrivonIntegrationHost.onForget`): the blocks its reader kept for it, and every pin the node holds in it, listed and let go of
// until the node lists none. A node that cannot be asked leaves the pins where they are: the browser tells a host again the spaces it missed when the host next starts, and the node's
// own store holds nothing under a name the browser no longer gives out. Nothing here throws: what the handler throws is dropped.
import type { Keeps } from './keep.js'

/** One list holds at most 1000 pins, so this many rounds let go of far more than a store can hold. */
const MAX_ROUNDS = 20

export interface ForgetDeps {
  readonly keeps: Pick<Keeps, 'pins' | 'pin'>
  readonly reader: { readonly forget: (space: string) => void }
  readonly log?: (line: string) => void
}

/** The function `onForget` is given. */
export function createForget (deps: ForgetDeps): (spaces: readonly string[]) => Promise<void> {
  async function letGo (space: string): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const listed = await deps.keeps.pins(space)
      // A refused space is one the node would never keep in: nothing is held there.
      if (!listed.ok) { if (listed.failure !== 'refused') deps.log?.('[ipfs-node] a retired space could not be listed'); return }
      if (listed.pins.length === 0) return
      let letGo = 0
      for (const { cid } of listed.pins) {
        const reply = await deps.keeps.pin(space, cid, true)
        if (reply.ok) letGo++
        else if (reply.failure !== 'not-found') { deps.log?.('[ipfs-node] a pin of a retired space could not be let go of'); return }
      }
      // A list that names pins the node says it does not hold cannot be emptied by asking again.
      if (letGo === 0) return
    }
  }
  return async (spaces) => {
    for (const space of spaces) {
      deps.reader.forget(space)
      try { await letGo(space) } catch { /* the next retirement lists again */ }
    }
  }
}
