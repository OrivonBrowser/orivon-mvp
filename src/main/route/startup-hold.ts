// What a session's requests do between its being made and its first proxy setting being applied: they wait, so that nothing
// reaches the computer's DNS, its proxy or a tunnel's exit under a setting Orivon did not choose. A failed setting keeps the
// requests refused, never released. Pure over the sessions it is handed: the handler that waits is put on a session by the
// caller (`session-hold.ts`).

import { within } from './within.js'

/** What takes a handler off a session again. */
export interface HoldHandle {
  readonly remove: () => void
}

/**
 * The longest a request waits for a setting before it is refused. Above the ten seconds the route controller gives one change of
 * a session's proxy, so a slow one ends first; the session stays held after it, and the setting can still release it.
 */
export const HOLD_BOUND_MS = 15_000

export interface StartupHoldDeps<S extends object> {
  /** Puts the handler that makes every request of `target` wait on `gate`, ahead of every other handler of the session; a request is cancelled when `gate` rejects. */
  readonly install: (target: S, gate: () => Promise<void>) => HoldHandle
  /** How long a request waits before it is refused. */
  readonly boundMs?: number
}

export interface StartupHold<S extends object> {
  /** `target` was just made: its requests wait from now on. A session is begun once, however often this is called. */
  begin: (target: S) => void
  /** The first setting of `target` is applied, whatever it is: its requests go on, and the handler is taken off. */
  applied: (target: S) => void
  /** A setting of `target` failed before one was applied: its requests are refused, now and until a setting is applied. */
  failed: (target: S, error: unknown) => void
  /** Resolves when `target` may carry a request: at once for a session that is not held, once its setting is applied otherwise. Rejects while the setting failed, and after the bound. */
  wait: (target: S) => Promise<void>
  /** Whether requests of `target` wait or are refused now. */
  holding: (target: S) => boolean
}

interface Entry {
  failure: { readonly error: unknown } | undefined
  /** Settles at the next change of state; each change makes a new one. */
  changed: Promise<void>
  notify: () => void
  readonly handle: HoldHandle
  refused: boolean
}

export function createStartupHold<S extends object> (deps: StartupHoldDeps<S>): StartupHold<S> {
  const boundMs = deps.boundMs ?? HOLD_BOUND_MS
  const entries = new WeakMap<S, Entry>()
  /** Every session ever begun: a released one is not held again. */
  const begun = new WeakSet<S>()

  const next = (): Pick<Entry, 'changed' | 'notify'> => {
    let notify: () => void = () => {}
    const changed = new Promise<void>((resolve) => { notify = resolve })
    return { changed, notify }
  }
  /** Wakes the requests that wait, so each reads the new state. */
  const bump = (entry: Entry): void => {
    const wake = entry.notify
    Object.assign(entry, next())
    wake()
  }

  async function until (target: S): Promise<void> {
    for (;;) {
      const entry = entries.get(target)
      if (entry === undefined) return
      if (entry.failure !== undefined) throw entry.failure.error
      await entry.changed
    }
  }

  return {
    begin: (target) => {
      if (begun.has(target)) return
      // Installed before anything is recorded: a handler that could not be put on the session leaves no hold that claims to be one.
      const handle = deps.install(target, async () => { await wait(target) })
      begun.add(target)
      entries.set(target, { failure: undefined, refused: false, handle, ...next() })
    },
    applied: (target) => {
      const entry = entries.get(target)
      if (entry === undefined) return
      entries.delete(target)
      try {
        entry.handle.remove()
      } catch (error) {
        console.error('[route] taking the hold off a session failed:', error)
      }
      bump(entry)
    },
    failed: (target, error) => {
      const entry = entries.get(target)
      if (entry === undefined) return
      const first = entry.failure === undefined
      entry.failure = { error }
      if (first) console.error('[route] a new session has no proxy setting yet, so its requests are refused until it has one:', error)
      bump(entry)
    },
    wait,
    holding: (target) => entries.has(target)
  }

  async function wait (target: S): Promise<void> {
    const entry = entries.get(target)
    if (entry === undefined) return
    try {
      await within(until(target), boundMs, 'the session had no proxy setting in time')
    } catch (error) {
      if (!entry.refused && entries.get(target) === entry) {
        entry.refused = true
        console.error('[route] a request of a session with no proxy setting yet was refused:', error)
      }
      throw error
    }
  }
}
