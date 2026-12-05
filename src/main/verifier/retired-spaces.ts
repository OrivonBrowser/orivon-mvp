// Where the browser's store of code spaces (`CodePartitions`) says it retired some, so that the integration host, which starts later and apart, can tell the integrations that were handed them
// (`../integration-host/forget-sender.ts`). A tell before anyone listens is kept (up to `MAX_BUFFERED`) and given to the first listener when it listens: the listener is set when the
// standards are installed, after the store exists, and a retirement made before that is still owed to the integrations the ledger of an earlier run says were handed the space. A space
// handed before anyone listens is held with the call that hands it, which waits (up to `HAND_WAIT_MS`, and `MAX_BUFFERED` at once): when the first listener comes it is given each in turn,
// and a hand it refuses is a call refused, so no space reaches an integration that the sender did not record. No Electron.
import { noteProblem } from '../diagnostics/problem-hook.js'

/** The most tells kept, and the most spaces handed held, while nobody listens: a store that retires more than this before the host starts is not told of the rest, and a hand past it is refused. */
export const MAX_BUFFERED = 65_536
/** How long a space handed before anyone listens waits for a listener before its call is refused. */
export const HAND_WAIT_MS = 30_000

/** A space handed before anyone listens, with the call that waits for it to be recorded. */
interface Waiting {
  readonly principal: string
  readonly space: string
  readonly site: string | undefined
  readonly resolve: () => void
  readonly reject: (error: unknown) => void
  readonly timer: ReturnType<typeof setTimeout>
}

const refusal = (words: string): Error => Object.assign(new Error(words), { code: 'unavailable' })

/** Whoever listens gets what is told. */
export interface RetiredSpaces {
  readonly tell: (spaces: readonly string[]) => void
  /** Sets who is told; the last listener replaces the earlier one, and the first one is given at once what was told before any listened. */
  readonly listen: (listener: ((spaces: readonly string[]) => void) | undefined) => void
  /**
   * The integration `principal` is to be handed `space` in a protocol call's partition, for the top-level `site` of the page when it names one: it is told when the space is retired, as for a space a code call handed it.
   * Returns once the listener has recorded it, or, when none listens yet, a promise that settles when the first listener has. Throws, or the promise rejects, when the sender refuses the keep, or when no more
   * can be held for it or no listener came in time: the call is then not made, so no space is in use that was not recorded.
   */
  readonly hand: (principal: string, space: string, site?: string) => void | Promise<void>
  /** Sets who hears of each space a protocol call hands; the last listener replaces the earlier one, and the first is given in turn what was handed before any listened. */
  readonly listenHanded: (listener: ((principal: string, space: string, site?: string) => void) | undefined) => void
}

export function createRetiredSpaces (): RetiredSpaces {
  let listener: ((spaces: readonly string[]) => void) | undefined
  let handed: ((principal: string, space: string, site?: string) => void) | undefined
  const early: string[] = []
  const waiting: Waiting[] = []
  let told = false
  return {
    tell: (spaces) => {
      if (spaces.length === 0) return
      if (listener !== undefined) { listener(spaces); return }
      for (const space of spaces) if (early.length < MAX_BUFFERED) early.push(space)
    },
    listen: (next) => {
      listener = next
      if (next === undefined || early.length === 0) return
      next(early.splice(0))
    },
    hand: (principal, space, site) => {
      if (handed !== undefined) { handed(principal, space, site); return }
      if (waiting.length >= MAX_BUFFERED) throw refusal('no more spaces can be held for the integrations until the browser can record them')
      return new Promise<void>((resolve, reject) => {
        const entry: Waiting = { principal, space, site, resolve, reject, timer: setTimeout(() => {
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
          next(entry.principal, entry.space, entry.site)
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
