// Why names on a chain do or do not open, as the page tells its package for the bug report (`../main/chain-facts.ts`): the light client's state and failures, where its checkpoint came from and what is wrong with it,
// how far this computer's clock is off the servers', and how each of Orivon's servers answered, by place in the list asked. Numbers and closed words only: never an address, and nothing of a server the person named.
// The page sends a whole snapshot at most once a second (`createFactsReporter`), so one the browser did not take is said again as it stands; `factsRun` names the page's run, so the counts of a page that is gone
// are added to and not replaced. Ethereum's and Gnosis Chain's own; a test network's are not told. Plain, so the page and the main side read one definition.
import { OFFER_REPORT } from '../../../integrations/host-offer-wire.js'
import type { CheckpointReading } from './checkpoints.js'
import { FETCH_PROBLEMS } from './checkpoint-fetch.js'
import type { ClockLead } from './light-client/clock.js'
import { LIGHT_CLIENT_FAILURES } from './light-client/helios-errors.js'
import type { LightClientState } from './light-client/protocol.js'
import { SERVER_OUTCOMES, SERVER_ROLES } from './light-client/server-tally.js'
import type { ServerCounts, ServerOutcome, ServerRole } from './light-client/server-tally.js'
import { SERVER_CHAINS } from './servers.js'
import type { ServerChain } from './servers.js'

export const FACT_STATES = ['off', 'starting', 'syncing', 'synced', 'failed'] as const
export type FactState = typeof FACT_STATES[number]
export const CHECKPOINT_SOURCES = ['release', 'this-install', 'fetched'] as const
export const CHECKPOINT_PROBLEMS = ['clock-behind', 'too-old', 'not-served'] as const
/** The most places of each role a report states: a longer list is Orivon's own no more. */
export const MAX_PLACES: Readonly<Record<ServerRole, number>> = { execution: 8, consensus: 4, checkpoint: 4 }
/** How long the page waits before it says what changed, and how long it waits for the browser to take it. */
export const FACTS_AFTER_MS = 1000
export const FACTS_WAIT_MS = 2000
const MAX_COUNT = 1_000_000

/** Which of the servers of a client are the person's: none of those is counted. */
export interface OwnRoles { readonly execution: boolean, readonly consensus: boolean }

/** What one chain's client notes of itself. Never throws. */
export interface ChainFactsNotes {
  readonly state: (state: LightClientState) => void
  /** A client was started: what it reports of its servers, a snapshot of its counts each time, is added to what earlier clients counted. */
  readonly client: (own: OwnRoles) => (counts: readonly ServerCounts[]) => void
  /** A request to a checkpoint server ended, by its place in the list asked. */
  readonly checkpointServer: (place: number, outcome: ServerOutcome, own: OwnRoles) => void
  /** The beacon servers' time said how far this computer's clock is off, at a checkpoint fetch. */
  readonly lead: (lead: ClockLead) => void
  /** The checkpoint at hand may have changed: a start that had none says no state of its own. */
  readonly changed: () => void
}

/** What the page says of one chain. `lead`: the clock hook's word, once: a lead, `null` to take back what was said, absent to say nothing. */
export interface ChainFacts {
  readonly chain: ServerChain
  readonly run: number
  readonly state: FactState
  readonly failure?: string
  readonly failedStarts: number
  readonly msToFirstSync?: number
  /** How old the block names are read from is, while only a fallback beacon server answers. */
  readonly olderHeadMinutes?: number
  readonly source?: string
  readonly ageHours?: number
  readonly problem?: string
  readonly fetchProblem?: string
  readonly secondsBehind?: number
  readonly own: OwnRoles
  readonly servers: readonly ServerCounts[]
  readonly lead?: ClockLead | null
}

const placeKey = (role: ServerRole, place: number): string => `facts${role[0]!.toUpperCase()}${role.slice(1)}${String(place)}`
const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)
const count = (value: number): number => Math.min(value, MAX_COUNT)

/** The facts as the flat scalars the host's report door takes: at most 30 keys, under its 32. */
export function factsReport (facts: ChainFacts): Readonly<Record<string, string | number>> {
  const { lead } = facts
  const optional = { factsFailure: facts.failure, factsSyncMs: facts.msToFirstSync, factsOlderHead: facts.olderHeadMinutes, factsSource: facts.source, factsAgeHours: facts.ageHours, factsProblem: facts.problem, factsFetch: facts.fetchProblem, factsSeconds: facts.secondsBehind }
  return {
    factsChain: facts.chain,
    factsRun: facts.run,
    factsState: facts.state,
    factsFailed: count(facts.failedStarts),
    factsOwn: (facts.own.execution ? 1 : 0) + (facts.own.consensus ? 2 : 0),
    ...Object.fromEntries(Object.entries(optional).filter((entry): entry is [string, string | number] => entry[1] !== undefined)),
    ...(lead === undefined ? {} : lead === null ? { factsLeadOff: 1 } : { factsLead: Math.round(lead.ms), factsLeadBroad: lead.broad ? 1 : 0 }),
    ...Object.fromEntries(facts.servers.filter((server) => server.place <= MAX_PLACES[server.role]).map((server) => [placeKey(server.role, server.place), SERVER_OUTCOMES.map((outcome) => count(server[outcome])).join(',')]))
  }
}

/** The facts a report tells, or undefined for a report that is not one. A field that is not a closed word or a whole number is left out, never carried as it came. */
export function factsOfReport (report: Readonly<Record<string, string | number | boolean>>): ChainFacts | undefined {
  const chain = SERVER_CHAINS.find((each) => each === report['factsChain'])
  const state = FACT_STATES.find((each) => each === report['factsState'])
  const [run, failed, own] = [report['factsRun'], report['factsFailed'], report['factsOwn']]
  if (chain === undefined || state === undefined || !whole(run) || !whole(failed) || failed < 0 || !whole(own) || own < 0 || own > 3) return undefined
  const word = <Word extends string>(key: string, words: readonly Word[]): Word | undefined => words.find((each) => each === report[key])
  const number = (key: string): number | undefined => {
    const value = report[key]
    return whole(value) ? value : undefined
  }
  const servers: ServerCounts[] = []
  for (const role of SERVER_ROLES) {
    for (let place = 1; place <= MAX_PLACES[role]; place++) {
      const text = report[placeKey(role, place)]
      if (typeof text !== 'string' || !/^\d{1,7}(,\d{1,7})*$/.test(text)) continue
      const counts = text.split(',').map(Number)
      if (counts.length !== SERVER_OUTCOMES.length) continue
      servers.push({ role, place, ...Object.fromEntries(SERVER_OUTCOMES.map((outcome, index) => [outcome, counts[index]!])) } as ServerCounts)
    }
  }
  const ms = report['factsLead']
  const lead: ChainFacts['lead'] = report['factsLeadOff'] === 1 ? null : typeof ms === 'number' && Number.isFinite(ms) ? { ms, broad: report['factsLeadBroad'] === 1 } : undefined
  const optional = {
    failure: word('factsFailure', LIGHT_CLIENT_FAILURES),
    msToFirstSync: number('factsSyncMs'),
    olderHeadMinutes: number('factsOlderHead'),
    source: word('factsSource', CHECKPOINT_SOURCES),
    ageHours: number('factsAgeHours'),
    problem: word('factsProblem', CHECKPOINT_PROBLEMS),
    fetchProblem: word('factsFetch', FETCH_PROBLEMS),
    secondsBehind: number('factsSeconds'),
    lead
  }
  return {
    chain, run, state, failedStarts: count(failed), own: { execution: (own & 1) === 1, consensus: (own & 2) === 2 }, servers,
    ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value !== undefined))
  }
}

/** `into` with the counts of `from` added, server by server. */
export function addedServers (into: readonly ServerCounts[], from: readonly ServerCounts[]): ServerCounts[] {
  const all = into.map((counts) => ({ ...counts }))
  for (const counts of from) {
    const same = all.find((other) => other.role === counts.role && other.place === counts.place)
    if (same === undefined) all.push({ ...counts })
    else for (const outcome of SERVER_OUTCOMES) (same as Record<ServerOutcome, number>)[outcome] += counts[outcome]
  }
  return all
}

export interface FactsReporterDeps {
  readonly chain: ServerChain
  /** The page's own `fetch`. */
  readonly ownFetch: (url: string, init: RequestInit) => Promise<{ readonly ok?: boolean, readonly status?: number }>
  /** The checkpoint at hand now (`ChainSource.checkpointReading`). */
  readonly reading: () => CheckpointReading
  readonly now?: () => number
  readonly run?: number
  /** Runs `then` after `ms`; the page's timer unless a test stands one in. */
  readonly after?: (then: () => void, ms: number) => void
}

export function createFactsReporter (deps: FactsReporterDeps): ChainFactsNotes {
  const after = deps.after ?? ((then, ms) => { setTimeout(then, ms) })
  const now = deps.now ?? Date.now
  const run = deps.run ?? Math.floor(Math.random() * 1_000_000_000)
  let state: FactState = 'off'
  let failure: string | undefined
  let failedStarts = 0
  let startedAt: number | undefined
  let msToFirstSync: number | undefined
  let olderHeadMinutes: number | undefined
  let leadMs: number | undefined
  /** Whether the client that runs has synced: until then a checkpoint fetch's broad lead is the only word on the clock. */
  let synced = false
  let claim: ClockLead | null | undefined
  let own: OwnRoles = { execution: false, consensus: false }
  /** The latest snapshot of each client started in this page, and what the checkpoint requests counted. */
  const clients: Array<readonly ServerCounts[]> = []
  let checkpoints: ServerCounts[] = []
  let waiting = false
  let sending = false
  let changedSince = false
  /** A page on a tunnel's route is lent no report door, which answers 404: nothing there is ever taken. */
  let doorless = false

  const facts = (lead: ClockLead | null | undefined): ChainFacts => {
    const checkpoint = deps.reading()
    // Gnosis Chain keeps no checkpoint between starts, so `none-kept` says nothing is wrong with one.
    const problem = checkpoint.ok ? undefined : CHECKPOINT_PROBLEMS.find((each) => each === checkpoint.problem)
    return {
      chain: deps.chain, run, state, failedStarts, own,
      servers: clients.reduce<ServerCounts[]>((all, counts) => addedServers(all, counts), checkpoints),
      ...(failure === undefined ? {} : { failure }),
      ...(msToFirstSync === undefined ? {} : { msToFirstSync }),
      ...(olderHeadMinutes === undefined ? {} : { olderHeadMinutes }),
      ...(checkpoint.ok ? { source: checkpoint.source, ageHours: Math.round(checkpoint.ageSeconds / 3600) } : {}),
      ...(!checkpoint.ok && checkpoint.ageSeconds !== undefined ? { ageHours: Math.round(checkpoint.ageSeconds / 3600) } : {}),
      ...(problem === undefined ? {} : { problem }),
      ...(!checkpoint.ok && checkpoint.fetchProblem !== undefined ? { fetchProblem: checkpoint.fetchProblem } : {}),
      ...(leadMs === undefined ? {} : { secondsBehind: Math.round(leadMs / 1000) }),
      ...(lead === undefined ? {} : { lead })
    }
  }

  async function say (): Promise<void> {
    waiting = false
    // One report is on its way at a time, so an older word never lands after a newer one.
    if (sending) {
      soon()
      return
    }
    const lead = claim
    claim = undefined
    changedSince = false
    sending = true
    let taken = false
    try {
      const reply = await deps.ownFetch(OFFER_REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report: factsReport(facts(lead)) }), signal: AbortSignal.timeout(FACTS_WAIT_MS) })
      taken = reply.ok !== false
      doorless = reply.status === 404
    } catch {
      // The facts are for the report: nothing else fails for one that was not delivered.
    }
    sending = false
    if (taken) {
      if (changedSince) soon()
      return
    }
    if (claim === undefined) claim = lead
    soon()
  }
  const soon = (): void => {
    changedSince = true
    if (waiting || doorless) return
    waiting = true
    after(() => {
      // orivon:floating-ok -- `say` catches the failure of its own report, and nothing after the catch can throw
      void say()
    }, FACTS_AFTER_MS)
  }

  return {
    state: (next) => {
      state = next.state
      olderHeadMinutes = next.state === 'synced' ? next.olderHeadMinutes : undefined
      if (next.state === 'starting' || next.state === 'syncing') startedAt ??= now()
      if (next.state === 'failed') {
        failedStarts++
        failure = next.code ?? 'other'
      }
      if ((next.state === 'synced' || next.state === 'failed') && next.clockLeadMs !== undefined) leadMs = next.clockLeadMs
      if (next.state === 'synced') {
        synced = true
        if (startedAt !== undefined) msToFirstSync ??= Math.max(0, Math.round(now() - startedAt))
        claim = { ms: next.clockLeadMs ?? 0, broad: next.clockLeadBroad === true }
      }
      if (next.state === 'off') {
        synced = false
        claim = null
      }
      soon()
    },
    client: (roles) => {
      own = roles
      const at = clients.push([]) - 1
      soon()
      return (counts) => {
        // A server of the person's is said to be in use and nothing is counted for it.
        clients[at] = counts.filter((server) => !(server.role === 'execution' ? roles.execution : roles.consensus))
        soon()
      }
    },
    checkpointServer: (place, outcome, roles) => {
      own = roles
      if (roles.consensus) return
      checkpoints = addedServers(checkpoints, [{ role: 'checkpoint', place, answered: 0, cut: 0, refused: 0, silent: 0, nameNotFound: 0, unreachable: 0, [outcome]: 1 }])
      soon()
    },
    lead: (lead) => {
      leadMs ??= lead.ms
      if (!synced && lead.broad) claim = { ms: lead.ms, broad: true }
      soon()
    },
    changed: soon
  }
}
