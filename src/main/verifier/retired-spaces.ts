// Where the browser's store of code spaces (`CodePartitions`) says it retired some, so that the integration host, which starts later and apart, can tell the integrations that were handed them
// (`../integration-host/forget-sender.ts`). A tell, or a space handed, before anyone listens is kept (up to `MAX_BUFFERED` of each) and given to the first listener when it listens: the
// listener is set when the standards are installed, after the store exists, and a retirement made before that is still owed to the integrations the ledger of an earlier run says were
// handed the space. A forget that was owed when the browser started (`createForgetsPayer`) is made as soon as the verifier host listens, which can be before the standards are installed, so a
// tell made before anyone listens is also written down as it is told, in a file the first listener's sender reads at the next start when the browser quit before it listened. No Electron.
import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isPartition } from '../../integrations/host-protocol.js'
import type { TunnelKind } from '../route/route-state.js'

/** The most tells, and the most spaces handed, kept while nobody listens: a store that retires more than this before the host starts is not told of the rest. */
export const MAX_BUFFERED = 65_536

/** Where the verifier's folder keeps the stamps told before anyone listened, one to a line. */
export const RETIRED_EARLY_FILE = 'retired-before-listen.txt'

/** Whoever listens gets what is told, and says whether it wrote down what it owes for it: false keeps the early file, which is read again at the next start. */
type Listener = (spaces: readonly string[]) => boolean | void

/** Whoever listens gets what is told. */
export interface RetiredSpaces {
  readonly tell: (spaces: readonly string[]) => void
  /**
   * Names the file a tell made before anyone listens is written down in as it is told (none: it is kept in memory only, as in a private session, which keeps nothing). What an earlier run told and no
   * listener was given is read from it now and is given to the first listener ahead of what this run tells. A file that cannot be read or written leaves the tells in memory, as they are without one.
   */
  readonly writeAhead: (file: string | undefined) => void
  /** Sets who is told; the last listener replaces the earlier one, and the first one is given at once what was told before any listened. */
  readonly listen: (listener: Listener | undefined) => void
  /** The integration `principal` was handed `space` in a protocol call's partition, to its instance on `route` when the load is on a tunnel: it is told when the space is retired, as for a space a code call handed it. */
  readonly hand: (principal: string, space: string, route?: TunnelKind) => void
  /** Sets who hears of each space a protocol call handed; the last listener replaces the earlier one, and the first is given at once what was handed before any listened. */
  readonly listenHanded: (listener: ((principal: string, space: string, route?: TunnelKind) => void) | undefined) => void
}

/** What a stamp told is written as: itself and a line break, so a stamp that holds one is never written. */
const writable = (space: string): boolean => isPartition(space) && !space.includes('\n')

/** The stamps a file holds, in the order they were written: a line a quit cut short (no line break after it) or that is no stamp is not one. */
function stampsIn (file: string): string[] {
  try {
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.pop()
    return lines.filter(writable).slice(0, MAX_BUFFERED)
  } catch {
    return []
  }
}

export function createRetiredSpaces (): RetiredSpaces {
  let listener: Listener | undefined
  let handed: ((principal: string, space: string, route?: TunnelKind) => void) | undefined
  let ahead: string | undefined
  const early: string[] = []
  const earlyHanded: Array<readonly [string, string, TunnelKind | undefined]> = []
  /** Appends the stamps told, or writes the file whole as `spaces` (none: it is deleted) when `whole`; a file that cannot be written leaves them in memory, which is where they are told from. */
  function writeDown (spaces: readonly string[], whole = false): void {
    if (ahead === undefined || (spaces.length === 0 && !whole)) return
    try {
      if (spaces.length === 0) { rmSync(ahead, { force: true }); return }
      mkdirSync(dirname(ahead), { recursive: true })
      const text = spaces.map((space) => `${space}\n`).join('')
      if (whole) writeFileAtomic(ahead, text)
      else appendFileSync(ahead, text)
    } catch {
      // Told of from memory all the same; a file left is told again at the next start, which does nothing the second time.
    }
  }
  /** Gives what was told before anyone listened to the listener, and forgets the file only once the listener says it wrote down what it owes for them: a quit before then, or a ledger that could not be written, leaves them to be told again. */
  function give (): void {
    if (listener === undefined || early.length === 0) return
    if (listener(early.splice(0)) !== false) writeDown([], true)
  }
  return {
    tell: (spaces) => {
      if (spaces.length === 0) return
      if (listener !== undefined) { listener(spaces); return }
      const kept = spaces.slice(0, Math.max(0, MAX_BUFFERED - early.length))
      for (const space of kept) early.push(space)
      writeDown(kept.filter(writable))
    },
    writeAhead: (file) => {
      ahead = file
      if (file === undefined) return
      const told = early.splice(0)
      for (const space of [...stampsIn(file), ...told]) if (early.length < MAX_BUFFERED) early.push(space)
      if (listener === undefined) writeDown(early.filter(writable), true)
      else give()
    },
    listen: (next) => {
      listener = next
      give()
    },
    hand: (principal, space, route) => {
      if (handed !== undefined) { handed(principal, space, route); return }
      if (earlyHanded.length < MAX_BUFFERED) earlyHanded.push([principal, space, route])
    },
    listenHanded: (next) => {
      handed = next
      if (next === undefined) return
      for (const [principal, space, route] of earlyHanded.splice(0)) next(principal, space, route)
    }
  }
}

/** The one place the browser's store of code spaces tells of its retirements, and the integration host hears. */
export const retiredSpaces: RetiredSpaces = createRetiredSpaces()
