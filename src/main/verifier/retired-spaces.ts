// Where the browser's store of code spaces (`CodePartitions`) says it retired some, so that the integration host, which starts later and apart, can tell the integrations that were handed them
// (`../integration-host/forget-sender.ts`). A tell before anyone listens is kept (up to `MAX_BUFFERED`) and given to the first listener when it listens: the listener is set when the
// standards are installed, after the store exists, and a retirement made before that is still owed to the integrations the ledger of an earlier run says were handed the space. A forget that was owed
// when the browser started (`createForgetsPayer`) is made as soon as the verifier host listens, which can be before the standards are installed, so a tell made before anyone listens is also written down as
// it is told, in a file the first listener's sender reads at the next start when the browser quit before it listened. A space handed before anyone listens is held with the call that hands it, which waits
// (up to `HAND_WAIT_MS`, and `MAX_BUFFERED` at once): when the first listener comes it is given each in turn, and a hand it refuses is a call refused, so no space reaches an integration that the sender did not
// record. No Electron.
import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isPartition } from '../../integrations/host-protocol.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { TunnelKind } from '../route/route-state.js'

/** The most tells kept, and the most spaces handed held, while nobody listens: a store that retires more than this before the host starts is not told of the rest, and a hand past it is refused. */
export const MAX_BUFFERED = 65_536
/** How long a space handed before anyone listens waits for a listener before its call is refused. */
export const HAND_WAIT_MS = 30_000

/** A space handed before anyone listens, with the call that waits for it to be recorded. */
interface Waiting {
  readonly principal: string
  readonly space: string
  readonly to: HandedTo
  readonly resolve: () => void
  readonly reject: (error: unknown) => void
  readonly timer: ReturnType<typeof setTimeout>
}

const refusal = (words: string): Error => Object.assign(new Error(words), { code: 'unavailable' })

/** Where the verifier's folder keeps the stamps told before anyone listened, one to a line. */
export const RETIRED_EARLY_FILE = 'retired-before-listen.txt'

/** Whoever listens gets what is told, and says whether it wrote down what it owes for it: false keeps the early file, which is read again at the next start. */
type Listener = (spaces: readonly string[]) => boolean | void

/** Whoever listens gets what is told. */
export interface RetiredSpaces {
  readonly tell: (spaces: readonly string[]) => void
  /** Hears every space told, as it is told and whether or not a listener is set: whoever holds something under a space in this process lets it go. Returns the unsubscribe. */
  readonly watch: (watcher: (spaces: readonly string[]) => void) => () => void
  /**
   * Names the file a tell made before anyone listens is written down in as it is told (none: it is kept in memory only, as in a private session, which keeps nothing). What an earlier run told and no
   * listener was given is read from it now and is given to the first listener ahead of what this run tells. A file that cannot be read or written leaves the tells in memory, as they are without one.
   */
  readonly writeAhead: (file: string | undefined) => void
  /**
   * Sets who is told; the last listener replaces the earlier one, and the first one is given at once what was told before any listened. `asleep` is the listener's answer to `asleep` below.
   */
  readonly listen: (listener: Listener | undefined, asleep?: (spaces: readonly string[]) => boolean) => void
  /**
   * Whether a host that held data under one of `spaces`, just retired, was not reached and hears it at its next start: what the browser told is out of reach by name, and what a host holds under it
   * is let go of then. False when nobody listens, since nothing is then known.
   */
  readonly asleep: (spaces: readonly string[]) => boolean
  /**
   * The integration `principal` is to be handed `space` in a protocol call's partition, for the top-level `site` of the page when it names one and to its instance on `route` when the call is answered by one: it is
   * told when the space is retired, as for a space a code call handed it. Returns once the listener has recorded it, or, when none listens yet, a promise that settles when the first listener has. Throws, or the
   * promise rejects, when the sender refuses the keep, or when no more can be held for it or no listener came in time: the call is then not made, so no space is in use that was not recorded.
   */
  readonly hand: (principal: string, space: string, to?: HandedTo) => void | Promise<void>
  /** Sets who hears of each space a protocol call hands; the last listener replaces the earlier one, and the first is given in turn what was handed before any listened. */
  readonly listenHanded: (listener: ((principal: string, space: string, to: HandedTo) => void) | undefined) => void
}

/** What a space handed to an integration is for: the top-level `site` of the page when it names one, and the `route` of the instance that answers (none: the integration's own host). */
export interface HandedTo {
  readonly site?: string
  readonly route?: TunnelKind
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
  let asking: ((spaces: readonly string[]) => boolean) | undefined
  let handed: ((principal: string, space: string, to: HandedTo) => void) | undefined
  let ahead: string | undefined
  const early: string[] = []
  const watchers = new Set<(spaces: readonly string[]) => void>()
  const waiting: Waiting[] = []
  let told = false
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
      for (const watcher of watchers) {
        try { watcher(spaces) } catch (error) { console.error('[verifier] a watcher of the retired spaces failed:', error) }
      }
      if (listener !== undefined) { listener(spaces); return }
      const kept = spaces.slice(0, Math.max(0, MAX_BUFFERED - early.length))
      for (const space of kept) early.push(space)
      writeDown(kept.filter(writable))
    },
    watch: (watcher) => {
      watchers.add(watcher)
      return () => { watchers.delete(watcher) }
    },
    writeAhead: (file) => {
      ahead = file
      if (file === undefined) return
      const told = early.splice(0)
      for (const space of [...stampsIn(file), ...told]) if (early.length < MAX_BUFFERED) early.push(space)
      if (listener === undefined) writeDown(early.filter(writable), true)
      else give()
    },
    listen: (next, asleep) => {
      listener = next
      asking = next === undefined ? undefined : asleep
      give()
    },
    asleep: (spaces) => asking?.(spaces) === true,
    hand: (principal, space, to = {}) => {
      if (handed !== undefined) { handed(principal, space, to); return }
      if (waiting.length >= MAX_BUFFERED) throw refusal('no more spaces can be held for the integrations until the browser can record them')
      return new Promise<void>((resolve, reject) => {
        const entry: Waiting = { principal, space, to, resolve, reject, timer: setTimeout(() => {
          waiting.splice(waiting.indexOf(entry), 1)
          reject(refusal('the browser could not record the space in time'))
        }, HAND_WAIT_MS) }
        entry.timer.unref()
        waiting.push(entry)
      })
    },
    listenHanded: (next) => {
      handed = next
      if (next === undefined) return
      let refused = 0
      const held = waiting.splice(0)
      for (const entry of held) {
        clearTimeout(entry.timer)
        try {
          next(entry.principal, entry.space, entry.to)
          entry.resolve()
        } catch (error) {
          // The listener refuses a keep only when the ledger holds all it may: that call is refused, never one whose space the sender did not record, and the rest are recorded.
          refused += 1
          entry.reject(error)
        }
      }
      if (refused > 0 && !told) {
        told = true
        noteProblem({ area: 'retired-spaces', summary: `Page loads were refused while the browser recorded what it handed integrations before it could: ${String(refused)} of ${String(held.length)} (this is noted once).`, code: 'hands-refused-on-replay', detail: `${String(refused)}/${String(held.length)}` })
      }
    }
  }
}

/** The one place the browser's store of code spaces tells of its retirements, and the integration host hears. */
export const retiredSpaces: RetiredSpaces = createRetiredSpaces()
