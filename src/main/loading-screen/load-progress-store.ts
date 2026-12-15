// The steps of the loads the verifier host reports, kept for the loading screen to draw and, once a load ends, for a bug report to tell. The
// host sends the whole list each time (`load-progress`, `host-messages.ts` checks it), so the store keeps the latest and never grows past its caps.

import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { declaredRowsOf } from '../../integrations/load-rows.js'
import { OTHER_NAMES_KEY } from '../../integrations/registry-model.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { BUILTIN_ROW_IDS, installedRowName, rowNameOf } from '../../protocols/resolution/load-order.js'
import type { LoadStep, LoadSteps, PageFiles } from '../../protocols/resolution/progress.js'
import type { RecordType } from '../../protocols/resolution/records.js'
import type { FetchRoute } from '../../protocols/verifier-host/protocol.js'
import { RESOLVER_TITLES } from '../../protocols/resolution/records.js'
import type { LoadReading } from '../diagnostics/diagnostics-facts.js'

/** How long the steps of a load that ended are kept: a screen that opens a moment after the load ended still reads them. */
export const KEPT_AFTER_END_MS = 60_000
/** The most loads kept at once, the one told of longest ago dropped first. */
export const MAX_KEPT_LOADS = 64
/** The most ended loads a report tells. */
export const REPORTED_LOADS = 20

/** The rows the registry holds, as the store reads them: only the ones the browser ships itself decide what a report may say. */
export type ShippedRows = () => readonly Pick<IntegrationEntry, 'id' | 'type' | 'key' | 'name' | 'builtIn' | 'declaration'>[]
/**
 * The ids of the rows the packets this build lists add at a profile's first start. Every build carries them, so a report that names one tells nothing of the person; a row
 * the person added is never among them, whatever it is called.
 */
export type ListedRowIds = ReadonlySet<string>

/** What a report may say a step was done by: the resolvers and rows of the load order every Orivon has, in the words their steps carry. The rows the browser ships (`ShippedRows`) add theirs. */
const LOAD_ORDER_BY: ReadonlySet<string> = new Set(['Orivon', ...RESOLVER_TITLES, ...BUILTIN_ROW_IDS.map((id) => rowNameOf(id))])
const INSTALLED = 'installed'

/** The names every surface gives the load-order rows a shipped declaration brings, which are what a step of a load through one says it was done by. */
const loadRowNamesOf = (row: Pick<IntegrationEntry, 'declaration'>): string[] => {
  const { declaration } = row
  return declaration === undefined ? [] : declaredRowsOf(declaration).map((facts) => installedRowName({ type: facts.record as RecordType, name: declaration.name, source: facts.source }))
}

/**
 * The words and namespaces a report may carry as the rows the browser ships hold them now: never an integration the person added, whatever it is called. A name a row the person added
 * also goes by is no word of the browser's own, so a step of that row is told as `installed` even where the browser's own list holds the name.
 */
function reportable (rows: ShippedRows, listed: ListedRowIds): { readonly by: ReadonlySet<string>, readonly namespaces: ReadonlySet<string> } {
  const all = rows()
  const isShipped = (row: ReturnType<ShippedRows>[number]): boolean => row.builtIn || listed.has(row.id)
  const shipped = all.filter(isShipped)
  const added = new Set(all.filter((row) => !isShipped(row)).flatMap((row) => [row.name, ...loadRowNamesOf(row)]))
  return {
    by: new Set([...LOAD_ORDER_BY, ...shipped.flatMap((row) => [row.name, ...loadRowNamesOf(row)])].filter((name) => !added.has(name))),
    namespaces: new Set([...shipped.filter((row) => row.type === 'name-resolution' && row.key !== OTHER_NAMES_KEY).map((row) => row.key), ...shipped.filter((row) => row.type === 'protocol').map((row) => `${row.key}:`)])
  }
}

type Listener = (steps: LoadSteps) => void

interface Kept {
  readonly host: string
  readonly partition: string
  readonly route: FetchRoute
  readonly steps: LoadSteps
  /** When main was told the load ended; absent while it goes. */
  readonly endedAt?: number
  /** What a report says of the load, made when it ended and made again when the files it counted afterwards grew or its page was shown. */
  readonly reading?: LoadReading
}

/** A report's words for a load that ended: the kind of name, the outcome and the time each step took, and nothing the load named or said. `shownMs`: when its page was shown, once told. */
function readingOf (host: string, steps: LoadSteps, rows: ShippedRows, listed: ListedRowIds, shownMs?: number): LoadReading {
  const namespace = BUILTIN_ADDRESSES.servedName(host)?.namespace
  const known = reportable(rows, listed)
  const total = steps.steps.reduce((most, step) => Math.max(most, step.endedMs ?? step.startedMs), 0)
  const { files } = steps
  return {
    namespace: namespace !== undefined && known.namespaces.has(namespace) ? namespace : INSTALLED,
    outcome: steps.ended ?? 'failed',
    ms: Math.round(total),
    steps: steps.steps.map((step) => ({ stage: step.stage, by: known.by.has(step.by) ? step.by : INSTALLED, state: step.state, ms: Math.round(Math.max(0, (step.endedMs ?? total) - step.startedMs)) })),
    ...(files !== undefined && { files: { asked: files.asked, served: files.served, failed: files.failed, ...(files.cancelled !== undefined && { cancelled: files.cancelled }), bytes: files.bytes, ...(files.lastEndedMs !== undefined && { lastMs: Math.round(files.lastEndedMs) }) } }),
    ...(shownMs !== undefined && { shownMs })
  }
}

/** Whether a count of `now` is lower than the one `before` told: the host's counts only grow, so such a message is an older one arriving late. */
const wentDown = (before: PageFiles | undefined, now: PageFiles): boolean =>
  before !== undefined && (now.asked < before.asked || now.served < before.served || now.failed < before.failed || (now.cancelled ?? 0) < (before.cancelled ?? 0) || now.bytes < before.bytes)

export class LoadProgressStore {
  /** In the order each load was last told, longest ago first. */
  private readonly kept = new Map<string, Kept>()
  private readonly listeners = new Map<string, Set<Listener>>()
  private ended: LoadReading[] = []
  /** The start of the last load seen to end under each key, past the load's own time in `kept`, so a message of it that comes late is not taken for a new load. */
  private readonly finished = new Map<string, number>()

  constructor (private readonly now: () => number = Date.now, private rows: ShippedRows = () => [], private listed: ListedRowIds = new Set()) {}

  /** Reads the rows the browser ships from `rows` from now on, at each load that ends, `listed` being the ids of the ones its packets add: before this, and without a registry, no name resolver is the browser's own. */
  followRows (rows: ShippedRows, listed: ListedRowIds = new Set()): void {
    this.rows = rows
    this.listed = listed
  }

  /** The latest message of the load of `host` in `partition` over `route`, as the verifier host sent it and main checked it. */
  record (host: string, partition: string, route: FetchRoute, steps: LoadSteps): void {
    const key = keyOf(host, partition, route)
    this.forgetExpired()
    const before = this.kept.get(key)
    if (before === undefined && steps.ended !== undefined && this.finished.get(key) === steps.startedAt) return
    // A message of an earlier load, or one that follows the end of this one, is late: the screen never goes back. What the page asked for after the end is the one thing it may add.
    if (before !== undefined && steps.startedAt === before.steps.startedAt && before.endedAt !== undefined) {
      this.recordFiles(key, before, steps)
      return
    }
    if (before !== undefined && steps.startedAt < before.steps.startedAt) return
    const reading = steps.ended === undefined ? undefined : readingOf(host, steps, this.rows, this.listed)
    this.kept.delete(key)
    this.kept.set(key, { host, partition, route, steps, ...(steps.ended !== undefined && { endedAt: this.now() }), ...(reading !== undefined && { reading }) })
    for (const oldest of this.kept.keys()) {
      if (this.kept.size <= MAX_KEPT_LOADS) break
      this.kept.delete(oldest)
    }
    if (reading !== undefined) this.ended = [reading, ...this.ended].slice(0, REPORTED_LOADS)
    if (steps.ended !== undefined) this.finish(key, steps.startedAt)
    for (const listener of [...this.listeners.get(key) ?? []]) tell(listener, steps)
  }

  private finish (key: string, startedAt: number): void {
    this.finished.delete(key)
    this.finished.set(key, startedAt)
    for (const oldest of this.finished.keys()) {
      if (this.finished.size <= MAX_KEPT_LOADS) break
      this.finished.delete(oldest)
    }
  }

  /**
   * The page of the load of `host` in `partition` over `route` that began at `startedAt` was shown, now. A report is told how long after the load began, once and
   * only for a load that ended well and is still kept; the report's reading takes it and so does every later reading of the load.
   */
  pageShown (host: string, partition: string, route: FetchRoute, startedAt: number): void {
    const key = keyOf(host, partition, route)
    this.forgetExpired()
    const before = this.kept.get(key)
    if (before?.reading === undefined || before.steps.startedAt !== startedAt || before.steps.ended !== 'loaded' || before.reading.shownMs !== undefined) return
    const reading: LoadReading = { ...before.reading, shownMs: Math.max(0, Math.round(this.now() - startedAt)) }
    this.kept.set(key, { ...before, reading })
    this.ended = this.ended.map((kept) => kept === before.reading ? reading : kept)
  }

  /** A message of a load that ended well, told again with the files its page has asked for since: the kept steps and end stay, the files and the report's reading are the new ones. Counts that went down, and a message without any, are dropped. */
  private recordFiles (key: string, before: Kept, message: LoadSteps): void {
    const { files } = message
    if (before.steps.ended !== 'loaded' || message.ended !== 'loaded' || files === undefined || wentDown(before.steps.files, files)) return
    const steps: LoadSteps = { ...before.steps, files }
    const reading = before.reading === undefined ? undefined : readingOf(before.host, steps, this.rows, this.listed, before.reading.shownMs)
    this.kept.delete(key)
    this.kept.set(key, { ...before, steps, ...(reading !== undefined && { reading }) })
    if (before.reading !== undefined && reading !== undefined) this.ended = this.ended.map((kept) => kept === before.reading ? reading : kept)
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

/** Reads the rows the browser ships from the registry, so a report names a name resolver of its own by the namespace it holds and by its name. */
export const followShippedRows = (rows: ShippedRows, listed?: ListedRowIds): void => { store.followRows(rows, listed) }
/** Keeps what the verifier host said of a load. */
export const recordLoadProgress = (host: string, partition: string, route: FetchRoute, steps: LoadSteps): void => { store.record(host, partition, route, steps) }
/** The steps of the load of `host` in `partition` over `route`, now and as they change: what the loading screen draws. Returns the unsubscribe. */
export const onLoadProgress = (host: string, partition: string, route: FetchRoute, listener: Listener): (() => void) => store.onLoadProgress(host, partition, route, listener)
/** The page of the load of `host` in `partition` over `route` that began at `startedAt` was shown: what a report tells of the load gains the time. */
export const recordPageShown = (host: string, partition: string, route: FetchRoute, startedAt: number): void => { store.pageShown(host, partition, route, startedAt) }
/** Ends the loads still going as failed: the verifier host that ran them is gone. */
export const failRunningLoads = (): void => { store.failRunning() }
/** The last loads that ended, in a report's words. */
export const loadReadings = (): readonly LoadReading[] => store.readings()
