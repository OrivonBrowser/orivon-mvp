// What the browser keeps of the pages it read for a caller: who, which website, how each read ended and how many bytes came, never an address
// beyond the website, a header or a word of the page. It lives in memory for the run and is bounded; the report states it as counts.
import { parsePrincipal, type Principal } from '../../../broker/policy/principal.js'
import { MAX_RECORDED_READS } from './limits.js'
import type { ReadRoad } from '../../route/public-read/proxy-road.js'

/** How a read ended: a fixed word, so a report can say it without saying anything the page or the caller wrote. */
export type ReadOutcome =
  | 'read' | 'denied' | 'bad-address' | 'not-https' | 'credentials' | 'port' | 'not-public'
  | 'inside' | 'connected-inside' | 'unobserved' | 'proxy' | 'unresolved' | 'redirects' | 'bad-redirect' | 'unreachable' | 'timeout' | 'cancelled'

export interface RecordedRead {
  readonly at: number
  readonly caller: Principal
  /** The website the read ended at (scheme, host and port), or none when the address was not one. */
  readonly origin: string | undefined
  readonly outcome: ReadOutcome
  readonly status: number | undefined
  /** The bytes of the page read from the network. */
  readonly bytes: number
}

/** One caller's reads of one website, as a report states them. */
export interface ReadSummary {
  /** `integration:<declaration id>`, `site`, or the browser's own caller by name: never the origin of the site that offered an integration. */
  readonly caller: string
  readonly origin: string
  readonly reads: number
  readonly outcomes: Readonly<Record<string, number>>
  readonly bytes: number
}

export interface FetchRecord {
  /** Keeps `read`, and counts it on `road`, the road its last request took: a read that sent no request is counted on none. */
  add (read: RecordedRead, road?: ReadRoad): void
  entries (): readonly RecordedRead[]
  /** The reads grouped by caller and website, the most recent group first. */
  summary (): readonly ReadSummary[]
  /** How many reads of the run each road carried, above zero only: counts, never a website, an address or a url. They name nothing, so forgetting reads leaves them. */
  roads (): Readonly<Record<string, number>>
  clear (): void
  /** Forgets the reads of the site at `origin`: those it made, those of the integrations it offers, and those that read it. */
  forgetSite (origin: string): void
  /** Forgets the reads that began from `from` to `to`, both included. */
  forgetBetween (from: number, to: number): void
}

/** The origin of the site a caller stands for: the site itself, or the site that offers the integration. */
export function siteOfCaller (caller: Principal): string | undefined {
  const parsed = parsePrincipal(caller)
  return parsed?.kind === 'site' || parsed?.kind === 'integration' ? parsed.origin : undefined
}

/** A caller as a report names it, with no origin of a site in it. */
export function callerWord (caller: Principal): string {
  const parsed = parsePrincipal(caller)
  switch (parsed?.kind) {
    case 'integration': return `integration:${parsed.declarationId}`
    case 'site': return 'site'
    case 'internal': return `internal:${parsed.name}`
    default: return 'other'
  }
}

export function createFetchRecord (): FetchRecord {
  let kept: RecordedRead[] = []
  const carried = new Map<ReadRoad, number>()
  return {
    add (read, road) {
      if (road !== undefined) carried.set(road, (carried.get(road) ?? 0) + 1)
      kept.push(read)
      if (kept.length > MAX_RECORDED_READS) kept = kept.slice(-MAX_RECORDED_READS)
    },
    entries: () => [...kept],
    summary () {
      const groups = new Map<string, { caller: string, origin: string, reads: number, outcomes: Record<string, number>, bytes: number }>()
      for (const read of [...kept].reverse()) {
        const caller = callerWord(read.caller)
        const origin = read.origin ?? '-'
        const key = `${caller}\n${origin}`
        const group = groups.get(key) ?? { caller, origin, reads: 0, outcomes: {}, bytes: 0 }
        group.reads += 1
        group.outcomes[read.outcome] = (group.outcomes[read.outcome] ?? 0) + 1
        group.bytes += read.bytes
        groups.set(key, group)
      }
      return [...groups.values()]
    },
    roads: () => Object.fromEntries(carried),
    clear () { kept = []; carried.clear() },
    forgetSite (origin) { kept = kept.filter((read) => siteOfCaller(read.caller) !== origin && read.origin !== origin) },
    forgetBetween (from, to) { kept = kept.filter((read) => read.at < from || read.at > to) }
  }
}
