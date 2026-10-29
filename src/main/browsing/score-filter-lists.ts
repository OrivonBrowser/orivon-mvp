// The block lists of the Web3 Score providers that are on: each provider's `filters.json` fetched whole, kept in memory,
// asked for again once a day, and joined into the one matcher the gate cancels requests by
// (../sessions/score-filter-gate.ts). A provider whose "Use its block list" switch is off is not asked at all, and a list is
// matched on this computer: the provider never learns which page the person opened, only that the browser keeps its list.
import { FILTERS_FILE, filterMatcher, listsInUse, parseFilters } from '../../trust/score-filters.js'
import type { FilterMatcher, ScoreFilters } from '../../trust/score-filters.js'
import type { ScoreSource } from '../../trust/score-mix.js'
import { describeProvider } from './score-provider-client.js'
import type { FetchedJson } from './score-provider-client.js'

/** How long a list is kept before the provider is asked again. */
export const LIST_KEPT_MS = 24 * 60 * 60_000
/** After a list could not be read, the provider is asked again this soon. */
export const RETRY_AFTER_MS = 15 * 60_000
/** How often the lists are looked at to see which are due. */
const CHECK_EVERY_MS = 15 * 60_000

/** What the browser holds of one provider's block list, for the Scores page. */
export type ListStatus =
  | { readonly kind: 'held', readonly rules: number, readonly updated: string }
  /** The provider publishes no block list. */
  | { readonly kind: 'none' }
  /** The provider's new file breaks the standard and is not used; the last list read, if any, is still in use. */
  | { readonly kind: 'unusable', readonly reason: string }
  /** The provider could not be asked; its last list, if it gave one, is still in use. */
  | { readonly kind: 'unreachable', readonly reason: string }

export interface ScoreFilterListsDeps {
  /** The providers that are on, in the person's order, read at each use so a change applies at once. */
  readonly sources: () => readonly ScoreSource[]
  /** The ids of the providers whose block list the person turned off. */
  readonly off: () => ReadonlySet<string>
  readonly isDevEthName: (host: string) => boolean
  /** Fetches one file of a provider: the browser's own request, so it leaves the way the browser's own requests do. */
  readonly fetchJson: (url: string) => Promise<FetchedJson>
  readonly now?: () => number
  readonly log?: (line: string) => void
}

export interface ScoreFilterLists {
  /** What the lists of the providers in use block, joined; the same function until a list or a switch changes. */
  readonly matcher: () => FilterMatcher
  /** Whether any list is in use: the gate registers itself only while one is. */
  readonly inUse: () => boolean
  /** What the browser holds of a provider's list; undefined before the provider was asked. */
  readonly status: (id: string) => ListStatus | undefined
  /** Asks every provider that is on, whose switch is on and whose list is not kept, for it. Never throws. */
  readonly refresh: () => Promise<void>
  /** Begins asking: now, and whenever a list falls due. Returns the way to stop. */
  readonly start: () => () => void
  /** Called when a list is read, dropped or the lists in use change; returns the way to stop listening. */
  readonly onChange: (listener: () => void) => () => void
  /** The providers that are on, or a switch, changed: the matcher is made again, the listeners are told and, once `start` has run, what is missing is asked for. */
  readonly changed: () => void
}

interface Held {
  readonly address: string
  readonly at: number
  readonly status: ListStatus
  /** The list in use; kept through a failed refresh. */
  readonly filters: ScoreFilters | undefined
  /** Whether asking again soon may change the answer: only a provider that did not get to answer. */
  readonly retrySoon: boolean
}

export function createScoreFilterLists (deps: ScoreFilterListsDeps): ScoreFilterLists {
  const now = deps.now ?? Date.now
  const log = deps.log ?? ((line: string) => { console.log(line) })
  const held = new Map<string, Held>()
  const asking = new Map<string, Promise<void>>()
  const listeners = new Set<() => void>()
  // A change asks for lists only once the browser has begun to (`start`).
  let started = false
  // Made again only after a change, so a request costs a lookup and not a pass over the registry.
  let current: { readonly lists: ScoreFilters[], readonly matcher: FilterMatcher } | undefined

  /** The lists to match by: those of the providers that are on, whose switch is on and of which a list is held. */
  function listsNow (): ScoreFilters[] {
    const sources = deps.sources()
    const byId = new Map<string, ScoreFilters>()
    for (const source of sources) {
      const entry = held.get(source.id)
      if (entry?.filters !== undefined && entry.address === source.address) byId.set(source.id, entry.filters)
    }
    return listsInUse(sources, byId, deps.off())
  }

  function made (): NonNullable<typeof current> {
    if (current === undefined) {
      const lists = listsNow()
      current = { lists, matcher: filterMatcher(lists) }
    }
    return current
  }

  const tell = (): void => {
    current = undefined
    for (const listener of [...listeners]) listener()
  }

  function due (source: ScoreSource): boolean {
    const entry = held.get(source.id)
    if (entry === undefined || entry.address !== source.address) return true
    return now() - entry.at >= (entry.retrySoon ? RETRY_AFTER_MS : LIST_KEPT_MS)
  }

  async function ask (source: ScoreSource): Promise<void> {
    const before = held.get(source.id)
    const kept = before?.address === source.address ? before.filters : undefined
    const described = await describeProvider(source.address, deps.isDevEthName, deps.fetchJson)
    let next: Held
    if (described.kind === 'unreachable') {
      const reason = described.verdict.status === 'unreachable' ? described.verdict.reason : 'it could not be asked'
      next = { address: source.address, at: now(), status: { kind: 'unreachable', reason }, filters: kept, retrySoon: described.verdict.status === 'unreachable' && described.verdict.retryMs !== undefined }
    } else {
      const url = `${described.base}/${FILTERS_FILE}`
      const fetched = await deps.fetchJson(url)
      if (fetched.kind === 'missing') {
        next = { address: source.address, at: now(), status: { kind: 'none' }, filters: undefined, retrySoon: false }
      } else if (fetched.kind === 'failed') {
        next = { address: source.address, at: now(), status: { kind: 'unreachable', reason: fetched.reason }, filters: kept, retrySoon: fetched.transient === true }
      } else {
        const read = parseFilters(fetched.body)
        next = read.kind === 'ok'
          ? { address: source.address, at: now(), status: { kind: 'held', rules: read.filters.rules.length, updated: read.filters.updated }, filters: read.filters, retrySoon: false }
          : { address: source.address, at: now(), status: { kind: 'unusable', reason: `${url}: ${read.reason}.` }, filters: kept, retrySoon: false }
      }
    }
    held.set(source.id, next)
    if (next.status.kind === 'held') log(`[score-filters] ${source.name}: a block list of ${String(next.status.rules)} rules, updated ${next.status.updated}`)
    else if (next.status.kind !== 'none' || before?.status.kind !== 'none') log(`[score-filters] ${source.name}: ${next.status.kind}${'reason' in next.status ? `, ${next.status.reason}` : ''}`)
    tell()
  }

  async function refresh (): Promise<void> {
    const wanted = deps.sources()
    const stale = [...held.keys()].filter((id) => !wanted.some((source) => source.id === id))
    for (const id of stale) held.delete(id)
    if (stale.length > 0) tell()
    const off = deps.off()
    const asks = wanted.filter((source) => !off.has(source.id) && due(source)).map(async (source) => {
      const running = asking.get(source.id)
      if (running !== undefined) { await running; return }
      const run = ask(source).catch((error: unknown) => { log(`[score-filters] ${source.name}: ${error instanceof Error ? error.message : String(error)}`) }).finally(() => { asking.delete(source.id) })
      asking.set(source.id, run)
      await run
    })
    await Promise.all(asks)
  }

  return {
    matcher: () => made().matcher,
    inUse: () => made().lists.some((list) => list.rules.length > 0),
    status: (id) => held.get(id)?.status,
    refresh,
    start: () => {
      started = true
      refresh().catch(() => {})
      const timer = setInterval(() => { refresh().catch(() => {}) }, CHECK_EVERY_MS)
      timer.unref()
      return () => { clearInterval(timer) }
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    changed: () => {
      tell()
      if (started) refresh().catch(() => {})
    }
  }
}
