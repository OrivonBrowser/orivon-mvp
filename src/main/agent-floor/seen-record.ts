// What the browser has shown an AI agent in one run, kept in memory only: the addresses and references of the answers it gave that agent, and, for an
// agent it believes about them, the ones in the person's own words. A read of one of these is not asked about; any other is (`reads.ts`).
import type { Principal } from '../../broker/policy/principal.js'

/** The most addresses and references kept for the answers of one run, and for the person's words; the oldest go first. */
export const MAX_SEEN_KEYS = 4096
export const MAX_SAID_KEYS = 512

/** A run that nothing has touched for this long is over: an agent whose host went to sleep leaves no Stop to end it. */
export const RUN_IDLE_MS = 60 * 60_000

interface Run {
  /** The conversation the person's words belong to; a run of an agent that has none keeps this unset. */
  conversation: string | undefined
  readonly said: Set<string>
  readonly shown: Set<string>
  /** What the agent stored itself: a read of one shows it nothing new, since it wrote every byte. */
  readonly authored: Set<string>
  touched: number
}

export interface SeenRecord {
  /** Notes keys of what the browser answered `agent` with. */
  show (agent: Principal, keys: Iterable<string>): void
  /** Notes keys of the person's own words; a different `conversation` than the run was begun for starts the run again. */
  say (agent: Principal, conversation: string, keys: Iterable<string>): void
  /** Notes keys of content `agent` stored itself. */
  author (agent: Principal, keys: Iterable<string>): void
  /** Whether `agent` stored this key itself in the run under way. */
  wrote (agent: Principal, key: string): boolean
  /** Whether the browser showed `agent` this key, or the person wrote it, in the run under way. */
  has (agent: Principal, key: string): boolean
  /** Ends the run of `agent`. */
  end (agent: Principal): void
  endAll (): void
}

function fill (into: Set<string>, keys: Iterable<string>, max: number): void {
  for (const key of keys) {
    into.delete(key)
    into.add(key)
    if (into.size > max) {
      const oldest = into.values().next()
      if (oldest.done !== true) into.delete(oldest.value)
    }
  }
}

export function createSeenRecord (now: () => number): SeenRecord {
  const runs = new Map<Principal, Run>()

  /** The run of `agent`, or none when it was never begun or has been idle past its time. */
  function current (agent: Principal): Run | undefined {
    const run = runs.get(agent)
    if (run === undefined) return undefined
    if (now() - run.touched > RUN_IDLE_MS) {
      runs.delete(agent)
      return undefined
    }
    return run
  }

  function begin (agent: Principal): Run {
    const run = current(agent) ?? { conversation: undefined, said: new Set<string>(), shown: new Set<string>(), authored: new Set<string>(), touched: now() }
    run.touched = now()
    runs.set(agent, run)
    return run
  }

  return {
    show: (agent, keys) => { fill(begin(agent).shown, keys, MAX_SEEN_KEYS) },
    author: (agent, keys) => { fill(begin(agent).authored, keys, MAX_SEEN_KEYS) },
    wrote: (agent, key) => current(agent)?.authored.has(key) === true,
    say (agent, conversation, keys) {
      const run = begin(agent)
      if (run.conversation !== undefined && run.conversation !== conversation) {
        run.said.clear()
        run.shown.clear()
      }
      run.conversation = conversation
      fill(run.said, keys, MAX_SAID_KEYS)
    },
    has (agent, key) {
      const run = current(agent)
      if (run === undefined) return false
      run.touched = now()
      return run.shown.has(key) || run.said.has(key)
    },
    end: (agent) => { runs.delete(agent) },
    endAll: () => { runs.clear() }
  }
}
