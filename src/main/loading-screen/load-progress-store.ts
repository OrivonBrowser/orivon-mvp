// The steps of the loads the verifier host reports, kept for the loading screen to draw and, once a load ends, for a bug report to tell. The
// host sends the whole list each time (`load-progress`, `host-messages.ts` checks it), so the store keeps the latest and never grows past its caps.

import { BUILTIN_PROTOCOLS, BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { namespacesOf } from '../../protocols/protocol.js'
import { BUILTIN_ROW_IDS, rowNameOf } from '../../protocols/resolution/load-order.js'
import type { LoadStep, LoadSteps } from '../../protocols/resolution/progress.js'
import type { FetchRoute } from '../../protocols/verifier-host/protocol.js'
import { RESOLVER_TITLES } from '../../protocols/resolution/records.js'
import type { LoadReading } from '../diagnostics/diagnostics-facts.js'

/** How long the steps of a load that ended are kept: a screen that opens a moment after the load ended still reads them. */
export const KEPT_AFTER_END_MS = 60_000
/** The most loads kept at once, the one told of longest ago dropped first. */
export const MAX_KEPT_LOADS = 64
/** The most ended loads a report tells. */
export const REPORTED_LOADS = 20

/** What a report may say a step was done by: the resolvers and rows of the load order every Orivon has, in the words their steps carry. */
const BUILT_IN_BY: ReadonlySet<string> = new Set(['Orivon', ...Object.values(RESOLVER_TITLES), ...BUILTIN_ROW_IDS.map((id) => rowNameOf(id))])
const BUILT_IN_NAMESPACES: ReadonlySet<string> = new Set(BUILTIN_PROTOCOLS.flatMap(namespacesOf))
const INSTALLED = 'installed'

type Listener = (steps: LoadSteps) => void

interface Kept {
  readonly host: string
  readonly partition: string
  readonly route: FetchRoute
  readonly steps: LoadSteps
  /** When main was told the load ended; absent while it goes. */
  readonly endedAt?: number
}

/** A report's words for a load that ended: the kind of name, the outcome and the time each step took, and nothing the load named or said. */
function readingOf (host: string, steps: LoadSteps): LoadReading {
  const namespace = BUILTIN_ADDRESSES.servedName(host)?.namespace
  const total = steps.steps.reduce((most, step) => Math.max(most, step.endedMs ?? step.startedMs), 0)
  return {
    namespace: namespace !== undefined && BUILT_IN_NAMESPACES.has(namespace) ? namespace : INSTALLED,
    outcome: steps.ended ?? 'failed',
    ms: Math.round(total),
    steps: steps.steps.map((step) => ({ stage: step.stage, by: BUILT_IN_BY.has(step.by) ? step.by : INSTALLED, state: step.state, ms: Math.round(Math.max(0, (step.endedMs ?? total) - step.startedMs)) }))
  }
}

export class LoadProgressStore {
  /** In the order each load was last told, longest ago first. */
  private readonly kept = new Map<string, Kept>()
  private readonly listeners = new Map<string, Set<Listener>>()
  private ended: LoadReading[] = []

  constructor (private readonly now: () => number = Date.now) {}

  /** The latest message of the load of `host` in `partition` over `route`, as the verifier host sent it and main checked it. */
  record (host: string, partition: string, route: FetchRoute, steps: LoadSteps): void {
    const key = keyOf(host, partition, route)
    this.forgetExpired()
    const before = this.kept.get(key)
    // A message of an earlier load, or one that follows the end of this one, is late: the screen never goes back.
    if (before !== undefined && (steps.startedAt < before.steps.startedAt || (steps.startedAt === before.steps.startedAt && before.endedAt !== undefined))) return
    this.kept.delete(key)
    this.kept.set(key, { host, partition, route, steps, ...(steps.ended !== undefined && { endedAt: this.now() }) })
    for (const oldest of this.kept.keys()) {
      if (this.kept.size <= MAX_KEPT_LOADS) break
      this.kept.delete(oldest)
    }
    if (steps.ended !== undefined) this.ended = [readingOf(host, steps), ...this.ended].slice(0, REPORTED_LOADS)
    for (const listener of [...this.listeners.get(key) ?? []]) tell(listener, steps)
  }

  /** The steps kept for the load of `host` in `partition` over `route`, while it goes and for `KEPT_AFTER_END_MS` after it ended. */
  latest (host: string, partition: string, route: FetchRoute): LoadSteps | undefined {
    this.forgetExpired()
    return this.kept.get(keyOf(host, partition, route))?.steps
  }

  /**
   * Tells `listener` the steps kept now for `host` in `partition` over `route`, if any, and each message after; returns the unsubscribe. The steps kept
   * are told once the caller has the unsubscribe in hand (a microtask later), so a listener may call it on the first steps it is told.
   */
  onLoadProgress (host: string, partition: string, route: FetchRoute, listener: Listener): () => void {
    const key = keyOf(host, partition, route)
    const set = this.listeners.get(key) ?? new Set<Listener>()
    this.listeners.set(key, set)
    set.add(listener)
    if (this.latest(host, partition, route) !== undefined) {
      queueMicrotask(() => {
        const kept = set.has(listener) ? this.latest(host, partition, route) : undefined
        if (kept !== undefined) tell(listener, kept)
      })
    }
    return () => {
      set.delete(listener)
      if (set.size === 0 && this.listeners.get(key) === set) this.listeners.delete(key)
    }
  }

  /**
   * Ends every load still going as failed, a step running in it stopped: the verifier host that was running them is gone, and nothing else
   * will end them. They are told like any load that ends, so a screen watching one stops, and a report tells it.
   */
  failRunning (): void {
    const elapsed = (steps: LoadSteps): number => Math.max(0, this.now() - steps.startedAt)
    for (const { host, partition, route, steps } of [...this.kept.values()]) {
      if (steps.ended !== undefined) continue
      const stopped = steps.steps.map((step): LoadStep => {
        if (step.state !== 'running') return step
        const { fraction: _fraction, ...rest } = step
        return { ...rest, state: 'failed', detail: 'stopped', endedMs: Math.max(step.startedMs, elapsed(steps)) }
      })
      this.record(host, partition, route, { ...steps, steps: stopped, ended: 'failed' })
    }
  }

  /** The last `REPORTED_LOADS` loads that ended, newest first, in a report's words. */
  readings (): readonly LoadReading[] {
    return this.ended
  }

  private forgetExpired (): void {
    const now = this.now()
    for (const [key, { endedAt }] of this.kept) {
      if (endedAt !== undefined && now - endedAt >= KEPT_AFTER_END_MS) this.kept.delete(key)
    }
  }
}

/** Host names, partitions and routes hold no space, so a space cannot join two triples into one key. */
const keyOf = (host: string, partition: string, route: FetchRoute): string => `${host} ${partition} ${route}`

function tell (listener: Listener, steps: LoadSteps): void {
  try {
    listener(steps)
  } catch (error) {
    console.error('[loading-screen] a watcher of a load failed:', error)
  }
}

const store = new LoadProgressStore()

/** Keeps what the verifier host said of a load. */
export const recordLoadProgress = (host: string, partition: string, route: FetchRoute, steps: LoadSteps): void => { store.record(host, partition, route, steps) }
/** The steps of the load of `host` in `partition` over `route`, now and as they change: what the loading screen draws. Returns the unsubscribe. */
export const onLoadProgress = (host: string, partition: string, route: FetchRoute, listener: Listener): (() => void) => store.onLoadProgress(host, partition, route, listener)
/** Ends the loads still going as failed: the verifier host that ran them is gone. */
export const failRunningLoads = (): void => { store.failRunning() }
/** The last loads that ended, in a report's words. */
export const loadReadings = (): readonly LoadReading[] => store.readings()
