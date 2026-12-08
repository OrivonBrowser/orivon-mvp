// What main knows of the names sites keep put again: the list the verifier host last said, saved in the profile (`kept-names-record.ts`) and handed back to the host at its next
// start, and how many there are, which the hold on the node asks about. The host is the book (`protocols/verifier-host/kept-names.ts`); this is only where it is kept between runs.

import type { HeldName } from '../../protocols/verifier-host/keep-protocol.js'
import { keptNamesRecordIn } from './kept-names-record.js'
import type { KeptNamesRecord } from './kept-names-record.js'

export interface KeptNamesStore {
  /** Opens the record in the profile's folder, once, and reads what an earlier run saved. A private session, or no folder, keeps what the host says for the run alone. */
  open: (folder: string | undefined, privateSession: boolean) => void
  /** What an earlier run saved, then what the host last said. */
  held: () => readonly HeldName[]
  /** How many names sites keep, in all, and how many sites keep any: for the hold and the report, never a name or a site. */
  count: () => number
  counts: () => { readonly names: number, readonly sites: number }
  /** The host says what sites keep now: it is saved, and whoever watches is told. */
  say: (held: readonly HeldName[]) => void
  /** Called whenever the list changes; returns the unsubscribe. */
  onChange: (listener: () => void) => () => void
}

export function createKeptNamesStore (log: (line: string) => void = (line) => { console.log(line) }): KeptNamesStore {
  let record: KeptNamesRecord | undefined
  let held: readonly HeldName[] = []
  let opened = false
  let warned = false
  const listeners = new Set<() => void>()
  return {
    open (folder, privateSession) {
      if (opened) return
      opened = true
      if (privateSession || folder === undefined) return
      record = keptNamesRecordIn(folder)
      held = record.read().held
    },
    held: () => held,
    count: () => held.length,
    counts: () => ({ names: new Set(held.map((entry) => entry.name)).size, sites: new Set(held.map((entry) => entry.site)).size }),
    say (next) {
      held = next
      if (record?.write(next) === false && !warned) {
        warned = true
        log('[ipfs-announce] kept names: not kept in the profile')
      }
      for (const listener of [...listeners]) listener()
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}

/** The one the process runs: opened by `installStandards`, which knows the profile, before the host starts. */
export const keptNames = createKeptNamesStore()
