// What the node's page lets go of for a space the browser retired (`OrivonIntegrationHost.onForget`): the blocks its reader kept for it, and every pin the node holds in it, listed and let go of
// until the node lists none. The spaces are written down in the page's own storage the moment the handler receives them and leave it only when the node let go of everything it held there, so
// a node that cannot be asked (it is not up yet, or answers badly) leaves them pending and they are let go of when it next can be: after the page's node is held, and after the next health
// check that passes (`retry`). A page that was closed first reads them at its next start. Nothing here throws: what the handler throws is dropped.
import type { Keeps } from './keep.js'
import type { KeptSpaces } from './kept-spaces.js'

/** One list holds at most 1000 pins, so this many rounds let go of far more than a store can hold. */
const MAX_ROUNDS = 20
/** The name of the page's own storage item that holds the spaces still pending. */
export const PENDING_FORGETS = 'pending-forgets'
/** The most spaces held pending: the oldest is let go of past it. */
export const MAX_PENDING = 4096

export interface PendingStore {
  /** The spaces written down; none when nothing is, or the storage cannot be read. */
  readonly read: () => readonly string[]
  /** Replaces what is written down; may throw when the storage is full or gone. */
  readonly write: (spaces: readonly string[]) => void
}

export interface ForgetDeps {
  readonly keeps: Pick<Keeps, 'pins' | 'pin'>
  readonly reader: { readonly forget: (space: string) => void, readonly forgetAll: () => void }
  readonly pending: PendingStore
  /** The spaces this page asked the node to keep something in, which a clear lets go of as it does the ones the browser names. */
  readonly kept?: KeptSpaces
  readonly log?: (line: string) => void
}

export interface Forget {
  /** The function `onForget` is given: the spaces retired, or with `cleared` every one, which the page knows as the spaces it asked the node to keep something in. Records them, then lets go of what the node holds. */
  readonly hear: (spaces: readonly string[], cleared?: boolean) => Promise<void>
  /**
   * Writes the spaces down as pending, which is what the browser stops owing once it hears of it: true only when every one is written, and false, with nothing written and nothing listed forgotten, when the
   * storage could not take them or the list would pass `MAX_PENDING`, so a space is never dropped to make room and the browser keeps owing what was not written.
   */
  readonly record: (spaces: readonly string[], cleared?: boolean) => boolean
  /** Lets go again of the spaces still pending, when the node may be able to be asked. */
  readonly retry: () => Promise<void>
}

export function createForget (deps: ForgetDeps): Forget {
  let running: Promise<void> | undefined

  const pending = (): string[] => {
    try { return [...new Set(deps.pending.read())] } catch { return [] }
  }
  /** Whether the spaces were written: a list longer than `MAX_PENDING` is not, as nothing is let go of unlisted. */
  const write = (spaces: readonly string[]): boolean => {
    if (spaces.length > MAX_PENDING) { deps.log?.('[ipfs-node] too many retired spaces are still waiting for the node'); return false }
    try { deps.pending.write(spaces); return true } catch { deps.log?.('[ipfs-node] the retired spaces could not be written down'); return false }
  }

  /** Whether nothing remains of the space in the node: false when the node could not be asked or did not let go of a pin, which leaves it pending. */
  async function letGo (space: string): Promise<boolean> {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const listed = await deps.keeps.pins(space)
      // A refused space is one the node would never keep in: nothing is held there.
      if (!listed.ok) { if (listed.failure === 'refused') return true; deps.log?.('[ipfs-node] a retired space could not be listed'); return false }
      if (listed.pins.length === 0) return true
      let released = 0
      for (const { cid } of listed.pins) {
        const reply = await deps.keeps.pin(space, cid, true)
        if (reply.ok) released++
        else if (reply.failure !== 'not-found') { deps.log?.('[ipfs-node] a pin of a retired space could not be let go of'); return false }
      }
      // A list that names pins the node says it does not hold cannot be emptied by asking again.
      if (released === 0) return true
    }
    return false
  }

  async function sweep (): Promise<void> {
    let again: boolean
    do {
      let released = 0
      let left = 0
      for (const space of pending()) {
        let done = false
        try { done = await letGo(space) } catch { /* the next sweep lists again */ }
        if (done) { released++; write(pending().filter((held) => held !== space)) } else left++
      }
      // A node that answered for one space after another could not be asked for is asked for that one again; one that answered for none is left until it is next held or healthy.
      again = released > 0 && left > 0
    } while (again)
  }

  function record (named: readonly string[], cleared?: boolean): boolean {
    // A clear names no space: what the page listed is what it can let go of, and what its reader kept is every block of every space.
    const spaces = cleared === true ? [...new Set([...named, ...(deps.kept?.all() ?? [])])] : named
    if (cleared === true) deps.reader.forgetAll()
    else for (const space of spaces) deps.reader.forget(space)
    if (!write([...pending().filter((held) => !spaces.includes(held)), ...spaces])) return false
    // The list is emptied once the spaces are written down as pending, so a quit between the two loses none.
    if (cleared === true) deps.kept?.clear()
    else deps.kept?.release(spaces)
    return true
  }

  const retry = async (): Promise<void> => {
    // A sweep under way asks every pending space itself, so a retry made while it runs (the health check it makes passing) adds nothing.
    if (running !== undefined) { await running; return }
    running = sweep().finally(() => { running = undefined })
    await running
  }

  return {
    record,
    hear: async (named, cleared) => {
      record(named, cleared)
      await retry()
    },
    retry
  }
}
