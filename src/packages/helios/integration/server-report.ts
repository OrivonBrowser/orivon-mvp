// What the page tells the browser's side of its package about the servers of each light client it runs, Ethereum's and Gnosis Chain's, for the bug report (`../main/report-section.ts`): which kind of servers the client was
// started on (Orivon's, or ones the person named), how many execution servers and whether a beacon server are the person's, how many times an execution server was asked and how many of those did not answer well, and the
// closed word for the last way one did not. Each report names its chain, and the main side keeps one set of counts for each. Counts and closed words only: never an address, a key, a status text or a code a server chose (a status or a JSON-RPC code is folded to a word here, and a connection code to `unreachable`). The
// page counts as the servers answer and says what changed at most once a second (`createServerReporter`); the main side adds the changes up (`createServerCounts`). A change that was not taken is said again a second later, joined to what changed since. Plain, so the page and the main side read one definition.
import { OFFER_REPORT } from '../../../integrations/host-offer-wire.js'
import { SERVER_CHAINS } from './servers.js'
import type { ServerChain } from './servers.js'

/** Which kind of servers a client was started on: Orivon's, or any the person named. */
export const SERVER_KINDS = ['orivon', 'custom'] as const
export type ServerKind = typeof SERVER_KINDS[number]
/** The kinds, and `unknown` until a start has begun in this run to say. */
export const SERVER_CHOICES = ['unknown', ...SERVER_KINDS] as const
export type ServerChoice = typeof SERVER_CHOICES[number]

/** How an execution server failed: it did not answer in time, could not be reached, rate limited, answered a server error or another refusal by status, answered what is not JSON-RPC or a JSON-RPC error; `other` for the rest. */
export const SERVER_PROBLEMS = ['no-answer', 'unreachable', 'rate-limited', 'server-error', 'refused', 'not-rpc', 'rpc-error', 'other'] as const
export type ServerProblem = typeof SERVER_PROBLEMS[number]
/** The last failure's word, or `none` before there was one. */
export const SERVER_LAST_WORDS = ['none', ...SERVER_PROBLEMS] as const
export type ServerLast = typeof SERVER_LAST_WORDS[number]

/** The most own execution servers a report states: a person's list past it reads as this many. */
export const MAX_OWN_SERVERS = 64
/** The most calls one report adds, and the most a total reaches. */
export const MAX_REPORTED_CALLS = 1_000_000

/** How an execution server's trouble, as the light client notes it (a status or a code, in words), reads as a closed word. Whatever it does not know is `other`. */
export function serverProblemOf (problem: string): ServerProblem {
  if (problem === 'did not answer in time') return 'no-answer'
  if (problem.startsWith('could not be reached')) return 'unreachable'
  if (problem === 'answered 429') return 'rate-limited'
  if (/^answered 5\d\d$/.test(problem)) return 'server-error'
  if (/^answered \d{3}$/.test(problem)) return 'refused'
  if (problem === 'answered something that is not JSON-RPC') return 'not-rpc'
  if (problem.startsWith('answered a JSON-RPC error')) return 'rpc-error'
  return 'other'
}

/** What the page tells of the servers of one start: the kind, how many execution servers are the person's (none for Orivon's) and whether the beacon server is. */
export interface ServerChosen {
  readonly kind: ServerKind
  readonly own: number
  readonly beacon: boolean
}

/** What one report adds: the start it tells of, the calls that ended since the last report and how many of them failed, and the last failure's word. */
export interface ServerChange {
  readonly chosen?: ServerChosen
  readonly tried: number
  readonly failed: number
  readonly last?: ServerProblem
}

const CHAIN = 'serversChain'
const KIND = 'serversKind'
const OWN = 'serversOwn'
const BEACON = 'serversBeacon'
const TRIED = 'serversTried'
const FAILED = 'serversFailed'
const LAST = 'serversLast'

const count = (value: unknown, most: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= most
const plus = (a: number, b: number): number => Math.min(a + b, Number.MAX_SAFE_INTEGER)

/** The report of a change in the servers of `chain`, in flat scalars as the host's report door takes them. */
export function serversReport (chain: ServerChain, change: ServerChange): Readonly<Record<string, string | number>> {
  return {
    [CHAIN]: chain,
    ...(change.chosen === undefined ? {} : { [KIND]: change.chosen.kind, [OWN]: Math.min(change.chosen.own, MAX_OWN_SERVERS), [BEACON]: change.chosen.beacon ? 1 : 0 }),
    [TRIED]: Math.min(change.tried, MAX_REPORTED_CALLS),
    [FAILED]: Math.min(change.failed, MAX_REPORTED_CALLS),
    ...(change.last === undefined ? {} : { [LAST]: change.last })
  }
}

/** A change and the chain whose servers it tells of. */
export interface ServersTold {
  readonly chain: ServerChain
  readonly change: ServerChange
}

/** The change a report tells of and its chain, or undefined for a report that is not one, names a chain the section does not state, or any part of which is not a closed word or a whole count within its bound. */
export function serversOfReport (report: Readonly<Record<string, string | number | boolean>>): ServersTold | undefined {
  const chain = SERVER_CHAINS.find((each) => each === report[CHAIN])
  if (chain === undefined) return undefined
  const [tried, failed, last] = [report[TRIED], report[FAILED], report[LAST]]
  if (!count(tried, MAX_REPORTED_CALLS) || !count(failed, MAX_REPORTED_CALLS) || failed > tried) return undefined
  const word = last === undefined ? undefined : SERVER_PROBLEMS.find((each) => each === last)
  if (last !== undefined && word === undefined) return undefined
  const kind = report[KIND]
  if (kind === undefined) return { chain, change: { tried, failed, ...(word === undefined ? {} : { last: word }) } }
  const known = SERVER_KINDS.find((each) => each === kind)
  const [own, beacon] = [report[OWN], report[BEACON]]
  if (known === undefined || !count(own, MAX_OWN_SERVERS) || (beacon !== 0 && beacon !== 1)) return undefined
  return { chain, change: { chosen: { kind: known, own, beacon: beacon === 1 }, tried, failed, ...(word === undefined ? {} : { last: word }) } }
}

export interface ServerCounts {
  /** Adds what a report told. */
  readonly take: (change: ServerChange) => void
  /** The counts as they stand: the choice of the latest start, the calls and failures added up, and the last failure's word. */
  readonly read: () => { readonly choice: ServerChoice, readonly own: number, readonly beacon: number, readonly tried: number, readonly failed: number, readonly last: ServerLast }
}

/** The counts of a run: nothing is known of the choice until a start says, and no call has failed. */
export function createServerCounts (): ServerCounts {
  let choice: ServerChoice = 'unknown'
  let own = 0
  let beacon = 0
  let tried = 0
  let failed = 0
  let last: ServerLast = 'none'
  return {
    take: (change) => {
      if (change.chosen !== undefined) {
        choice = change.chosen.kind
        own = change.chosen.own
        beacon = change.chosen.beacon ? 1 : 0
      }
      tried = plus(tried, change.tried)
      failed = plus(failed, change.failed)
      if (change.last !== undefined) last = change.last
    },
    read: () => ({ choice, own, beacon, tried, failed, last })
  }
}

/** What the page notes of its client's servers. */
export interface ServerNotes {
  /** A client was started on these servers. */
  readonly chosen: (chosen: ServerChosen) => void
  /** An execution server ended an attempt (a read may make two, when a slower server is outrun by a faster one, which ends as no answer in time): `undefined` when it answered, else the words the light client notes for why not. Never throws. */
  readonly outcome: (problem: string | undefined) => void
}

/** How long the page waits before it says what changed, so a burst of calls is one report. */
export const REPORT_AFTER_MS = 1000
/** The longest the page waits for the browser to take one report. */
export const REPORT_WAIT_MS = 2000

export interface ServerReporterDeps {
  /** The chain whose client's servers this reporter tells of. */
  readonly chain: ServerChain
  /** The page's own `fetch`. */
  readonly ownFetch: (url: string, init: RequestInit) => Promise<{ readonly ok?: boolean, readonly status?: number }>
  /** Runs `then` after `ms`; the page's timer unless a test stands one in. */
  readonly after?: (then: () => void, ms: number) => void
}

/** The notes of a page, said to its package a second after the first change; a report the browser did not take is said again, joined to what changed since. */
export function createServerReporter (deps: ServerReporterDeps): ServerNotes {
  const after = deps.after ?? ((then, ms) => { setTimeout(then, ms) })
  let chosen: ServerChosen | undefined
  let tried = 0
  let failed = 0
  let last: ServerProblem | undefined
  let waiting = false
  let sending = false
  /** A page on a tunnel's route is lent no report door, which answers 404: nothing there is ever taken. */
  let doorless = false

  async function say (): Promise<void> {
    waiting = false
    // One report is on its way at a time, so an older word never lands after a newer one: what changed meanwhile is said when it has ended.
    if (sending) {
      soon()
      return
    }
    if (chosen === undefined && tried === 0) return
    const sent = { chosen, tried, failed, last }
    chosen = undefined
    tried = 0
    failed = 0
    last = undefined
    let taken = false
    sending = true
    try {
      const reply = await deps.ownFetch(OFFER_REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report: serversReport(deps.chain, { ...(sent.chosen === undefined ? {} : { chosen: sent.chosen }), tried: sent.tried, failed: sent.failed, ...(sent.last === undefined ? {} : { last: sent.last }) }) }), signal: AbortSignal.timeout(REPORT_WAIT_MS) })
      taken = reply.ok !== false
      doorless = reply.status === 404
    } catch {
      // The counts are for the report: a call is never failed for a report that was not delivered.
    }
    sending = false
    if (taken) return
    chosen ??= sent.chosen
    tried = Math.min(tried + sent.tried, MAX_REPORTED_CALLS)
    failed = Math.min(failed + sent.failed, MAX_REPORTED_CALLS)
    last ??= sent.last
    soon()
  }
  const soon = (): void => {
    if (waiting || doorless) return
    waiting = true
    after(() => {
      // orivon:floating-ok -- `say` catches the failure of its own report, and nothing after the catch can throw
      void say()
    }, REPORT_AFTER_MS)
  }

  return {
    chosen: (now) => { chosen = now; soon() },
    outcome: (problem) => {
      tried = Math.min(tried + 1, MAX_REPORTED_CALLS)
      if (problem !== undefined) {
        failed = Math.min(failed + 1, MAX_REPORTED_CALLS)
        last = serverProblemOf(problem)
      }
      soon()
    }
  }
}

/** One reporter for each chain whose servers the person chooses, so a chain's attempts and start are said under its own name and never joined to another's. */
export function createServerReporters (deps: Omit<ServerReporterDeps, 'chain'>): Readonly<Record<ServerChain, ServerNotes>> {
  return { ethereum: createServerReporter({ ...deps, chain: 'ethereum' }), gnosis: createServerReporter({ ...deps, chain: 'gnosis' }) }
}
