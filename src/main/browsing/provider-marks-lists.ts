// The marks of the Web3 Score providers that are on: each provider's `marks.json` fetched whole, kept in memory and asked for
// again once a day, as a block list is (./score-filter-lists.ts). A verdict is drawn in main with what is held here
// (./site-trust.ts), so no page and no renderer fetches or parses anything of a provider's.
import { MARKS_FILE, parseMarks } from '../../trust/provider-marks.js'
import type { MarksLookup, ProviderMarks } from '../../trust/provider-marks.js'
import type { ScoreSource } from '../../trust/score-mix.js'
import { describeProvider } from './score-provider-client.js'
import type { FetchedJson } from './score-provider-client.js'

/** How long a set is kept before the provider is asked again. */
export const MARKS_KEPT_MS = 24 * 60 * 60_000
/** After a provider could not be asked, it is asked again this soon. */
export const MARKS_RETRY_AFTER_MS = 15 * 60_000
/** How often the sets are looked at to see which are due. */
const CHECK_EVERY_MS = 15 * 60_000

/** What the browser holds of one provider's marks. */
export type MarksStatus =
  /** `undrawn` of the `marks` are never drawn: ink that does not read on its plate, or a restyle whose label is not the word of its grade. */
  | { readonly kind: 'held', readonly marks: number, readonly undrawn: number, readonly updated: string }
  /** The provider publishes no marks: its verdicts are drawn with Orivon's own. */
  | { readonly kind: 'none' }
  /** The provider's new file breaks the standard and is not used; the last set read, if any, is still in use. */
  | { readonly kind: 'unusable', readonly reason: string }
  /** The provider could not be asked; its last set, if it gave one, is still in use. */
  | { readonly kind: 'unreachable', readonly reason: string }

export interface ProviderMarksListsDeps {
  /** The providers that are on, in the person's order, read at each use so a change applies at once. */
  readonly sources: () => readonly ScoreSource[]
  readonly isDevEthName: (host: string) => boolean
  /** Fetches one file of a provider: the browser's own request, credential-less and capped, so it leaves the way the browser's own requests do. */
  readonly fetchJson: (url: string) => Promise<FetchedJson>
  readonly now?: () => number
  readonly log?: (line: string) => void
}

export interface ProviderMarksLists {
  /** What is held of the marks of the provider at `address`. A provider not asked yet is asked now, and `pending` until it answers. Never throws. */
  readonly lookup: (address: string) => MarksLookup
  readonly status: (address: string) => MarksStatus | undefined
  /** Asks every provider that is on and whose set is not kept. Never throws. */
  readonly refresh: () => Promise<void>
  /** Begins asking: now, and whenever a set falls due. Returns the way to stop. */
  readonly start: () => () => void
  /** Called when a set is read, replaced or dropped; returns the way to stop listening. */
  readonly onChange: (listener: () => void) => () => void
  /** The providers that are on changed: a provider no longer on loses its set, and once `start` has run a new one is asked. */
  readonly changed: () => void
}

interface Held {
  readonly at: number
  readonly status: MarksStatus
  /** The set in use; kept through a failed refresh and a file that breaks the standard. */
  readonly marks: ProviderMarks | undefined
  /** Whether asking again soon may change the answer: only a provider that did not get to answer. */
  readonly retrySoon: boolean
}

export function createProviderMarksLists (deps: ProviderMarksListsDeps): ProviderMarksLists {
  const now = deps.now ?? Date.now
  const log = deps.log ?? ((line: string) => { console.log(line) })
  const held = new Map<string, Held>()
  const asking = new Map<string, Promise<void>>()
  const listeners = new Set<() => void>()
  // Nothing is asked before the browser has begun to: a launch that is not about marks never reaches a provider for them.
  let started = false

  const tell = (): void => {
    for (const listener of [...listeners]) listener()
  }

  const nameOf = (address: string): string => deps.sources().find((source) => source.address === address)?.name ?? address

  function due (address: string): boolean {
    const entry = held.get(address)
    return entry === undefined || now() - entry.at >= (entry.retrySoon ? MARKS_RETRY_AFTER_MS : MARKS_KEPT_MS)
  }

  async function read (address: string): Promise<Held> {
    const kept = held.get(address)?.marks
    const described = await describeProvider(address, deps.isDevEthName, deps.fetchJson)
    if (described.kind === 'unreachable') {
      const reason = described.verdict.status === 'unreachable' ? described.verdict.reason : 'it could not be asked'
      return { at: now(), status: { kind: 'unreachable', reason }, marks: kept, retrySoon: described.verdict.status === 'unreachable' && described.verdict.retryMs !== undefined }
    }
    const url = `${described.base}/${MARKS_FILE}`
    const fetched = await deps.fetchJson(url)
    if (fetched.kind === 'missing') return { at: now(), status: { kind: 'none' }, marks: undefined, retrySoon: false }
    if (fetched.kind === 'failed') return { at: now(), status: { kind: 'unreachable', reason: fetched.reason }, marks: kept, retrySoon: fetched.transient === true }
    const parsed = parseMarks(fetched.body)
    return parsed.kind === 'ok'
      ? { at: now(), status: { kind: 'held', marks: parsed.marks.marks.length, undrawn: parsed.marks.marks.filter((mark) => !mark.readable).length, updated: parsed.marks.updated }, marks: parsed.marks, retrySoon: false }
      : { at: now(), status: { kind: 'unusable', reason: `${url}: ${parsed.reason}.` }, marks: kept, retrySoon: false }
  }

  /** One ask at a time per provider; a caller that finds one running waits for it. */
  async function ask (address: string): Promise<void> {
    const running = asking.get(address)
    if (running !== undefined) { await running; return }
    const run = (async (): Promise<void> => {
      const before = held.get(address)
      const next = await read(address)
      held.set(address, next)
      if (next.status.kind === 'held') log(`[score-marks] ${nameOf(address)}: ${String(next.status.marks)} marks${next.status.undrawn > 0 ? `, ${String(next.status.undrawn)} not drawn` : ''}, updated ${next.status.updated}`)
      else if (next.status.kind !== 'none' || before?.status.kind !== 'none') log(`[score-marks] ${nameOf(address)}: ${next.status.kind}${'reason' in next.status ? `, ${next.status.reason}` : ''}`)
      tell()
    })().catch((error: unknown) => { log(`[score-marks] ${nameOf(address)}: ${error instanceof Error ? error.message : String(error)}`) }).finally(() => { asking.delete(address) })
    asking.set(address, run)
    await run
  }

  async function refresh (): Promise<void> {
    const wanted = new Set(deps.sources().map((source) => source.address))
    const stale = [...held.keys()].filter((address) => !wanted.has(address))
    for (const address of stale) held.delete(address)
    if (stale.length > 0) tell()
    await Promise.all([...wanted].filter(due).map(ask))
  }

  return {
    lookup: (address) => {
      const entry = held.get(address)
      if (entry === undefined) {
        if (started && deps.sources().some((source) => source.address === address) && !asking.has(address)) ask(address).catch(() => {})
        return { marks: undefined, pending: started && deps.sources().some((source) => source.address === address) }
      }
      return { marks: entry.marks, pending: false }
    },
    status: (address) => held.get(address)?.status,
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
      if (started) refresh().catch(() => {})
      else tell()
    }
  }
}
