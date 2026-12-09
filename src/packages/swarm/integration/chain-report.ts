// What the node's page tells the package's main side of itself, for the bug report: where the node's key stands, how each call the node made for the chain ended, and how each transaction it sent was decided.
// Counts and closed words only: never a transaction, an address, an amount or a value a call carried. The page tells them as flat scalars, as the host's report door takes them (`MAX_REPORT_KEYS`): one report
// for each function (`chain.fn` and `chain.<outcome>`), one for the gate (`gate.allowed`, `gate.refused.<reason>`), and one for the key (`node.key`). A report of the chain's counts names the whole count of its
// function or of the gate and carries the stamp of this load of the page (`chain.page`), so a count that was lost is made up by the next while a run is held, and the browser's side adds up the loads of the
// page, which each count from none. The counts are those of every run of the node in this load: a run that ended is kept with the ones before it. Plain TypeScript for a Chromium page.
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

/** Where the node's key stands for a start: `kept` (the password is sealed by the system's secret store) or `session` (nothing could seal it: the key lives for this run only). */
export const NODE_KEY_STATES = ['kept', 'session'] as const
export type NodeKeyState = typeof NODE_KEY_STATES[number]

/** What a report holds: the counts of one function of the chain or those of the broadcast gate, each with the load of the page that counted them (none from a page that stamps nothing), or the state of the key. */
export type ChainReportPart =
  | { readonly kind: 'calls', readonly fn: string, readonly outcomes: Readonly<Record<string, number>>, readonly page: number | undefined }
  | { readonly kind: 'gate', readonly allowed: number, readonly refused: Readonly<Record<string, number>>, readonly page: number | undefined }
  | { readonly kind: 'key', readonly state: NodeKeyState }

export type ChainReport = Record<string, string | number>

const FN = 'chain.fn'
const ALLOWED = 'gate.allowed'
const PAGE = 'chain.page'
const KEY = 'node.key'

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/** The stamp of this load of the page: the time it began, a whole number that no other load of the page shares. The browser's side only compares stamps and never states one. */
export const pageLoad = (): number => Math.round(performance.timeOrigin)

/** The report of the key's state. */
export const keyReportOf = (state: NodeKeyState): ChainReport => ({ [KEY]: state })

/** The reports of `calls` and of `gate`, stamped with `load` when it is given: one for each function that was asked, and one for the gate once it has decided anything. A count of none is left out. */
export function reportsOf (calls: ChainCallCounts, gate: BroadcastCounts, load?: number): ChainReport[] {
  const reports: ChainReport[] = []
  const stamped = (report: ChainReport): ChainReport => load === undefined ? report : { ...report, [PAGE]: load }
  for (const [fn, outcomes] of Object.entries(calls).sort(([a], [b]) => a < b ? -1 : 1)) {
    const report: ChainReport = { [FN]: fn }
    for (const [outcome, count] of Object.entries(outcomes)) if (count > 0) report[`chain.${outcome}`] = count
    if (Object.keys(report).length > 1) reports.push(stamped(report))
  }
  const refused = REFUSALS.filter((reason) => gate.refused[reason] > 0)
  if (gate.allowed > 0 || refused.length > 0) {
    const report: ChainReport = { [ALLOWED]: gate.allowed }
    for (const reason of refused) report[`gate.refused.${reason}`] = gate.refused[reason]
    reports.push(stamped(report))
  }
  return reports
}

/** What a report holds, or undefined when it is no report of the node's chain or key. A function that is not one of the node's, a key that names no outcome or reason, a state that is no state of the key, and a value that is not a whole number above none are left out. */
export function partOfReport (report: Readonly<Record<string, string | number | boolean>>): ChainReportPart | undefined {
  const state = report[KEY]
  if (state !== undefined) return (NODE_KEY_STATES as readonly unknown[]).includes(state) ? { kind: 'key', state: state as NodeKeyState } : undefined
  const stamp = report[PAGE]
  const page = whole(stamp) ? stamp : undefined
  const fn = report[FN]
  if (typeof fn === 'string') {
    if (!CHAIN_NAMES.includes(fn)) return undefined
    const outcomes: Record<string, number> = {}
    for (const outcome of CHAIN_OUTCOMES) {
      const count = report[`chain.${outcome}`]
      if (whole(count)) outcomes[outcome] = count
    }
    return { kind: 'calls', fn, outcomes, page }
  }
  const allowed = report[ALLOWED]
  if (typeof allowed !== 'number') return undefined
  const refused: Record<string, number> = {}
  for (const reason of REFUSALS) {
    const count = report[`gate.refused.${reason}`]
    if (whole(count)) refused[reason] = count
  }
  return { kind: 'gate', allowed: whole(allowed) ? allowed : 0, refused, page }
}

/** How often the counts are looked at again while a node's chain is held: a call is no event of the report, and a report is sent only when its counts moved or the browser's side did not take it. */
export const CHAIN_REPORT_EVERY_MS = 5_000

export interface ChainReporter {
  /** A run of the node begins with `chain`: its counts are reported from now, beside those of the runs before it. A run that ends by itself, which is `finished` settling, is ended as one that was stopped. */
  readonly began: (chain: NodeChain, finished?: Promise<unknown>) => void
  /** The run of `chain` ended: its counts are kept with those of the runs before it, and reported at once. */
  readonly ended: (chain: NodeChain) => void
  /** The key a start opened is `kept` or `session`: told at once, and again with the counts until the browser's side has taken it. */
  readonly keyed: (kept: boolean) => void
}

const add = (into: Map<string, number>, key: string, count: number): void => { into.set(key, (into.get(key) ?? 0) + count) }

/** Sends the report to the browser's side, and says whether it was taken: a report the door refused or the network lost is sent again, by the next look, while it is not taken. */
export async function sendChainReport (report: ChainReport, post: typeof fetch = fetch): Promise<boolean> {
  try {
    return (await post(OFFER_REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report }) })).ok
  } catch {
    return false
  }
}

/**
 * Tells the browser's side, by `send`, the key's state and the counts of every run of the node in this load of the page (stamped `load`), each time they have moved since it last took them. A report that
 * was not taken (`send` says false) is sent again by the next look, which runs while a run is held.
 */
export function createChainReporter (send: (report: ChainReport) => Promise<boolean> = sendChainReport, everyMs = CHAIN_REPORT_EVERY_MS, load: number = pageLoad()): ChainReporter {
  /** What the runs that ended counted, by function and outcome, and what their gates decided. */
  const ended = new Map<string, Map<string, number>>()
  let allowedBefore = 0
  const refusedBefore = new Map<string, number>()
  const held = new Set<NodeChain>()
  /** What the browser's side took last, and what is on its way, by report: one is sent at a time, so an older count never arrives after a newer one. */
  const told = new Map<string, string>()
  const sending = new Set<string>()
  let state: NodeKeyState | undefined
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

  const deliver = (name: string, report: ChainReport): void => {
    const text = JSON.stringify(report)
    if (told.get(name) === text || sending.has(name)) return
    sending.add(name)
    void send(report).catch(() => false).then((taken) => {
      sending.delete(name)
      if (!taken) return
      told.set(name, text)
      // What moved while this was on its way is sent now, since no look may follow it.
      look()
    }).catch((error: unknown) => { console.error('[swarm] the chain report failed:', error) })
  }

  function look (): void {
    if (state !== undefined) deliver('key', keyReportOf(state))
    const { calls, gate } = totals()
    for (const report of reportsOf(calls, gate, load)) deliver(typeof report[FN] === 'string' ? `fn ${String(report[FN])}` : 'gate', report)
  }

  const stopLooking = (): void => {
    if (held.size > 0 || timer === undefined) return
    clearInterval(timer)
    timer = undefined
  }

  const end = (chain: NodeChain): void => {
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

  return {
    began (chain, finished) {
      held.add(chain)
      timer ??= setInterval(look, everyMs)
      if (finished !== undefined) void finished.then(() => { end(chain) }, () => { end(chain) })
    },
    ended: end,
    keyed (kept) {
      state = kept ? 'kept' : 'session'
      look()
    }
  }
}
