// What the node's page tells the package's main side of the node's chain, for the bug report: how each call the node made for the chain ended, and how each transaction it sent was decided. Counts and
// closed words only: never a transaction, an address, an amount or a value a call carried. The page tells them as flat scalars, as the host's report door takes them (`MAX_REPORT_KEYS`), in one report for each
// function (`chain.fn` and `chain.<outcome>`) and one for the gate (`gate.allowed`, `gate.refused.<reason>`); each report carries the whole count it names, so one that is lost is made up by the next. The counts
// are those of every run of the node in this page: a run that ended is kept with the ones before it. Plain TypeScript for a Chromium page.
import { OFFER_REPORT } from '../../../integrations/host-offer-wire.js'
import { CHAIN_FAILURES } from '../../../protocols/local-node/protocol.js'
import { CHAIN_FUNCTIONS } from '../node/chain-mapper.js'
import type { NodeChain } from './chain-use.js'
import { REFUSALS } from './node-broadcast-gate.js'
import type { BroadcastCounts, Refusal } from './node-broadcast-gate.js'
import type { ChainCallCounts } from './node-chain-answerer.js'

/** The names a call is counted under: the functions the node may ask, and `other` for any other. */
export const CHAIN_NAMES: readonly string[] = [...CHAIN_FUNCTIONS, 'other']
/** How a call ended: `ok`, a failure's code, or `oversized` for a call dropped for its size. */
export const CHAIN_OUTCOMES: readonly string[] = ['ok', ...CHAIN_FAILURES, 'oversized']

/** What a report holds: the counts of one function of the chain, or those of the broadcast gate. */
export type ChainReportPart =
  | { readonly kind: 'calls', readonly fn: string, readonly outcomes: Readonly<Record<string, number>> }
  | { readonly kind: 'gate', readonly allowed: number, readonly refused: Readonly<Record<string, number>> }

export type ChainReport = Record<string, string | number>

const FN = 'chain.fn'
const ALLOWED = 'gate.allowed'

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/** The reports of `calls` and of `gate`: one for each function that was asked, and one for the gate once it has decided anything. A count of none is left out. */
export function reportsOf (calls: ChainCallCounts, gate: BroadcastCounts): ChainReport[] {
  const reports: ChainReport[] = []
  for (const [fn, outcomes] of Object.entries(calls).sort(([a], [b]) => a < b ? -1 : 1)) {
    const report: ChainReport = { [FN]: fn }
    for (const [outcome, count] of Object.entries(outcomes)) if (count > 0) report[`chain.${outcome}`] = count
    if (Object.keys(report).length > 1) reports.push(report)
  }
  const refused = REFUSALS.filter((reason) => gate.refused[reason] > 0)
  if (gate.allowed > 0 || refused.length > 0) {
    const report: ChainReport = { [ALLOWED]: gate.allowed }
    for (const reason of refused) report[`gate.refused.${reason}`] = gate.refused[reason]
    reports.push(report)
  }
  return reports
}

/** The counts a report holds, or undefined when it is no report of the chain. A function that is not one of the node's, a key that names no outcome or reason, and a value that is not a whole number above none are left out. */
export function partOfReport (report: Readonly<Record<string, string | number | boolean>>): ChainReportPart | undefined {
  const fn = report[FN]
  if (typeof fn === 'string') {
    if (!CHAIN_NAMES.includes(fn)) return undefined
    const outcomes: Record<string, number> = {}
    for (const outcome of CHAIN_OUTCOMES) {
      const count = report[`chain.${outcome}`]
      if (whole(count)) outcomes[outcome] = count
    }
    return { kind: 'calls', fn, outcomes }
  }
  const allowed = report[ALLOWED]
  if (typeof allowed !== 'number') return undefined
  const refused: Record<string, number> = {}
  for (const reason of REFUSALS) {
    const count = report[`gate.refused.${reason}`]
    if (whole(count)) refused[reason] = count
  }
  return { kind: 'gate', allowed: whole(allowed) ? allowed : 0, refused }
}

/** How often the counts are looked at again while a node's chain is held: a call is no event of the report, and a report is sent only when its counts moved. */
export const CHAIN_REPORT_EVERY_MS = 5_000

export interface ChainReporter {
  /** A run of the node begins with `chain`: its counts are reported from now, beside those of the runs before it. */
  readonly began: (chain: NodeChain) => void
  /** The run of `chain` ended: its counts are kept with those of the runs before it, and reported at once. */
  readonly ended: (chain: NodeChain) => void
}

const add = (into: Map<string, number>, key: string, count: number): void => { into.set(key, (into.get(key) ?? 0) + count) }

/** Sends the report to the browser's side; a report that cannot be sent is dropped, since the count it names is sent whole again when it moves. */
export async function sendChainReport (report: ChainReport, post: typeof fetch = fetch): Promise<void> {
  await post(OFFER_REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report }) }).catch(() => {})
}

/** Tells the browser's side the counts of every run of the node in this page, by `send`, each time they have moved since it last told them. */
export function createChainReporter (send: (report: ChainReport) => Promise<void> = sendChainReport, everyMs = CHAIN_REPORT_EVERY_MS): ChainReporter {
  /** What the runs that ended counted, by function and outcome, and what their gates decided. */
  const ended = new Map<string, Map<string, number>>()
  let allowedBefore = 0
  const refusedBefore = new Map<string, number>()
  const held = new Set<NodeChain>()
  const told = new Map<string, string>()
  let timer: ReturnType<typeof setInterval> | undefined

  const totals = (): { calls: ChainCallCounts, gate: BroadcastCounts } => {
    const calls = new Map<string, Map<string, number>>()
    const put = (fn: string, outcome: string, count: number): void => {
      const outcomes = calls.get(fn) ?? new Map<string, number>()
      add(outcomes, outcome, count)
      calls.set(fn, outcomes)
    }
    for (const [fn, outcomes] of ended) for (const [outcome, count] of outcomes) put(fn, outcome, count)
    let allowed = allowedBefore
    const refused = Object.fromEntries(REFUSALS.map((reason) => [reason, refusedBefore.get(reason) ?? 0])) as Record<Refusal, number>
    for (const chain of held) {
      for (const [fn, outcomes] of Object.entries(chain.counts())) for (const [outcome, count] of Object.entries(outcomes)) put(fn, outcome, count)
      const gate = chain.gate.counts()
      allowed += gate.allowed
      for (const reason of REFUSALS) refused[reason] += gate.refused[reason]
    }
    return { calls: Object.fromEntries([...calls].map(([fn, outcomes]) => [fn, Object.fromEntries(outcomes)])), gate: { allowed, refused } }
  }

  const look = (): void => {
    const { calls, gate } = totals()
    for (const report of reportsOf(calls, gate)) {
      const name = typeof report[FN] === 'string' ? `fn ${String(report[FN])}` : 'gate'
      const text = JSON.stringify(report)
      if (told.get(name) === text) continue
      told.set(name, text)
      void send(report)
    }
  }

  const stopLooking = (): void => {
    if (held.size > 0 || timer === undefined) return
    clearInterval(timer)
    timer = undefined
  }

  return {
    began (chain) {
      held.add(chain)
      timer ??= setInterval(look, everyMs)
    },
    ended (chain) {
      if (!held.delete(chain)) return
      for (const [fn, outcomes] of Object.entries(chain.counts())) {
        const kept = ended.get(fn) ?? new Map<string, number>()
        for (const [outcome, count] of Object.entries(outcomes)) add(kept, outcome, count)
        ended.set(fn, kept)
      }
      const gate = chain.gate.counts()
      allowedBefore += gate.allowed
      for (const reason of REFUSALS) add(refusedBefore, reason, gate.refused[reason])
      look()
      stopLooking()
    }
  }
}
