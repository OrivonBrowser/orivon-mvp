// What the browser drops of a name once a call that changes it was signed: the verifier host's cached walk of the name and the mount of its site, so the next load reads the new record.
// A load between the signature and the block that mines the change reads the chain as it still is and keeps that answer, and a change can be mined minutes after it was signed, so the names are dropped
// at once and then on a back-off, each time after reading what the declared `now` answers, until it answers what the call sets. The drop that follows that read drops what a load before it kept; one more
// follows a step later, for a walk that read through another node than the landing read did (an integration may name the node for its own calls) and so kept the old record after it. A call whose
// result the browser cannot spell is dropped on the same back-off with nothing to read. Electron-free.
import { originOf } from './asking-place.js'
import { NAME_CALL_SHEET_MS } from './name-call-context.js'
import type { NameCallCandidate, NameCallLanding, NameCallStart } from './name-call-context.js'

/** How long after the signature the names are dropped and the change is read for the first time. Each wait after it doubles. */
export const NAME_CHANGE_FIRST_MS = 5_000
/** The longest wait between two reads. */
export const NAME_CHANGE_STEP_MAX_MS = 60_000
/** How long after the signature the browser keeps looking for the change: a change not mined by then is left to the ordinary life of what is cached. Provisional: the integration that sent the change is the one that knows when it was seen. */
export const NAME_CHANGE_CAP_MS = 15 * 60_000
/** The most names one call drops: a call carries a few. */
const MAX_NAMES = 8

export type NameLanding = NameCallLanding

/** One read of what the declared `now` answers now, ended by the signal. It never throws. */
export type NameLandingRead = (signal: AbortSignal) => Promise<NameLanding>

export interface NameForgetting {
  /** Drops what is kept of one name; it never throws, and a failure is nothing to the call that was signed. */
  readonly forget: (name: string) => void
  /** Sets a timer, as `setTimeout` does; the timer must not keep the process alive. */
  readonly later?: (run: () => void, ms: number) => void
  /** Told once for a change whose record the browser could read: whether it was seen before the cap (`true`), or the names were left uncached with it not seen yet (`false`). */
  readonly ended?: (seen: boolean) => void
}

const unrefLater = (run: () => void, ms: number): void => { setTimeout(run, ms).unref() }

/** The read of a signed call, or `pending` for none: what the node answered, and `unread` for a read that failed. */
async function readLanding (landing: NameLandingRead | undefined): Promise<NameLanding> {
  if (landing === undefined) return 'pending'
  const control = new AbortController()
  try {
    return await landing(control.signal)
  } catch {
    return 'unread'
  } finally {
    control.abort()
  }
}

/** The function the sign flow tells the names a signed call carries and, when the browser can spell the record the call leaves, how to read it (`SignFlowDeps.nameChanged`). */
export function nameChangeForgetter (forgetting: NameForgetting): (names: readonly string[], landing: NameLandingRead | undefined) => void {
  const later = forgetting.later ?? unrefLater
  return (names, landing) => {
    const each = [...new Set(names)].filter((name) => name !== '').slice(0, MAX_NAMES)
    const drop = (): void => {
      for (const name of each) {
        try {
          forgetting.forget(name)
        } catch (error) {
          console.error('[wallet] what was kept of a changed name could not be dropped:', error)
        }
      }
    }
    if (each.length === 0) return
    drop()
    const watch = (waited: number, wait: number): void => {
      later(() => {
        readLanding(landing).then((found) => {
          drop()
          const total = waited + wait
          if (found === 'landed') {
            forgetting.ended?.(true)
            later(drop, Math.min(wait * 2, NAME_CHANGE_STEP_MAX_MS))
          } else if (total >= NAME_CHANGE_CAP_MS) {
            if (landing !== undefined) forgetting.ended?.(false)
          } else {
            watch(total, Math.min(wait * 2, NAME_CHANGE_STEP_MAX_MS, NAME_CHANGE_CAP_MS - total))
          }
        }).catch((error: unknown) => { console.error('[wallet] a changed name could not be followed to its landing:', error) })
      }, wait)
    }
    watch(0, NAME_CHANGE_FIRST_MS)
  }
}

/** How the sign flow reads a signed call once more: through the call's own declared `now`, for the site root's route; undefined when the call does not let the browser spell what it leaves. */
export function landingOf (candidate: NameCallCandidate, root: string): NameLandingRead | undefined {
  const { landed } = candidate
  return landed === undefined ? undefined : async (signal) => await landed({ origin: originOf(root), signal, deadlineMs: NAME_CALL_SHEET_MS })
}

/** Tells the names a signed request changes, as its Crypto read them, with the Crypto's own look at whether the chain shows it yet. */
export function tellNamesChanged (told: ((names: readonly string[], landing: NameLandingRead | undefined) => void) | undefined, names: readonly string[], landed: () => Promise<NameLanding>): void {
  if (told !== undefined && names.length > 0) told(names, async () => await landed())
}

/** Tells what a signed name call changed to `told` (`SignFlowDeps.nameChanged`): nothing for a call that is no declared call, and nothing is read here that the confirmed signature did not make. */
export function tellNameChange (told: ((names: readonly string[], landing: NameLandingRead | undefined) => void) | undefined, start: NameCallStart | undefined, root: string): void {
  if (told !== undefined && start?.kind === 'candidate') told(start.candidate.changes, landingOf(start.candidate, root))
}
