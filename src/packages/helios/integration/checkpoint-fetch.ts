// Renews the light client's checkpoint at run time when the release's and the stored one have both aged past the
// limit, or when the beacon server found the one in use unusable. The checkpoint is the block at a finalized epoch's first
// slot that at least two operators name, that no server which answered contradicts, that the finalized head of a beacon
// server reaches, and that a server the light client bootstraps from serves a bootstrap for (ADR-0121). A server that
// cannot be reached neither helps nor blocks, and one server alone is never enough.
// Its date is judged by the servers' time when their `Date` headers agree that this computer's clock is off (ADR-0092).
// No `electron` import: the request, the clock and the servers come in.

import { CHAIN_PARAMS } from './chain-params.js'
import type { ChainParams } from './chain-params.js'
import { clockLead, judgeClock, MAX_LEAD_MS } from './light-client/clock.js'
import type { ClockLead, ClockReading } from './light-client/clock.js'
import { BEACON_HEDGE_MS } from './light-client/pace.js'
import { isCertificateDateError, isUntrustedCertificateError } from './light-client/cert-dates.js'
import { FUTURE_TOLERANCE_SECONDS, slotTimestamp } from './checkpoint.js'
import { FINALIZED_HEADER_PATH, CutShort, MalformedAnswer, NotFoundAnswer, blockRootPath, bootstrapPath, collect, headerPath, patient, readBlockRoot, readHeader, silence } from './checkpoint-answers.js'
import type { BeaconGet, Header, Silence, SilentServer } from './checkpoint-answers.js'

export { FINALIZED_HEADER_PATH, CutShort, MalformedAnswer, NotFoundAnswer, RateLimited, blockRootPath, bootstrapPath, headerPath, BOOTSTRAP_SEGMENT } from './checkpoint-answers.js'
export type { BeaconGet, SilentServer, ToldSilence } from './checkpoint-answers.js'

/** Every way an attempt can fail. A bug report names one of these and nothing else (`facts-report.ts`). */
export const FETCH_PROBLEMS = ['unreachable', 'rate-limited', 'malformed', 'not-finalized', 'disagree', 'future', 'too-old', 'clock-off', 'wrong-date', 'certificate-refused', 'too-few-servers', 'no-bootstrap', 'cut-short'] as const
export type FetchProblem = typeof FETCH_PROBLEMS[number]

export interface FetchedCheckpoint {
  readonly root: string
  readonly slot: number
  /** Unix seconds of the slot. */
  readonly timestamp: number
  /** The servers that named this root. */
  readonly servers: readonly string[]
}

export type FetchOutcome =
  /** `silent`: the servers that gave nothing to weigh, and why. */
  | { readonly ok: true, readonly checkpoint: FetchedCheckpoint, readonly silent?: readonly SilentServer[] }
  /** `leadMs`, with `clock-off`: how far this computer's clock is behind the servers', negative when ahead. */
  | { readonly ok: false, readonly problem: FetchProblem, readonly leadMs?: number, readonly silent?: readonly SilentServer[] }

/** Mainnet's; another chain's is in its `ChainParams`. */
export const SLOTS_PER_EPOCH = CHAIN_PARAMS.mainnet.slotsPerEpoch
/** How many finalized epochs back the search goes for a block the bootstrap is served for: about fifty minutes on mainnet. A head further behind the newest than this is a server that has stopped, not finality moving. */
export const MAX_EPOCHS_BACK = 8

/**
 * The longest one attempt may take, however many servers and epochs it goes through: requests wait for it
 * (`listeningGate.hold`). It leaves room on a link with 600 ms round trips and lost packets for the head, the root and the
 * bootstrap, each on a new connection, and for one server's rate limit.
 */
export const ATTEMPT_DEADLINE_MS = 40_000

export interface FetchOptions {
  /** The chain the servers follow, which fixes a slot's time, an epoch's first slot and how old a checkpoint may be; mainnet when absent. */
  readonly chain?: ChainParams
  /** How many distinct operators an attempt needs: 2 when independent servers must agree (the default), 1 to let the one server the person named stand alone, as the consensus server and the only voice. */
  readonly minServers?: 1 | 2
  /** Checkpoint servers that answer a block root and nothing else: they can agree or contradict, and name no head. */
  readonly rootOnly?: readonly string[]
  /** Servers besides `consensusRpc` the light client can bootstrap from, asked in turn when the one before does not serve the root. */
  readonly bootstrapFallbacks?: readonly string[]
  /** Roots the consensus server was found to have no bootstrap for: none is taken, the walk goes on past it. */
  readonly unserved?: ReadonlySet<string>
  /** Servers found unreachable lately: asked and waited for as the others are, since one may be back and contradict them, but asked last for a bootstrap. */
  readonly laggards?: ReadonlySet<string>
  readonly deadlineMs?: number
  /** Told how far the clock is behind the servers' (negative when ahead) each time their headers agree on it. */
  readonly onLead?: (lead: ClockLead) => void
  /** What the light client's other servers say of the clock: asked when the servers here agree on more than `MAX_LEAD_MS` and are not three operators themselves. */
  readonly otherClocks?: (asked: readonly string[]) => Promise<{ readonly readings: readonly ClockReading[], readonly asked: number }>
}

/** Two addresses of one host are one operator. */
function operatorOf (server: string): string {
  try { return new URL(server).origin } catch { return server }
}

const operators = (servers: Iterable<string>): number => new Set([...servers].map(operatorOf)).size

/**
 * How far the clock is off when the servers agree on a distance past `MAX_LEAD_MS`, which `clockLead` will not call a lead:
 * the same agreement, asked about their readings moved back to near this clock. Such a distance is only reported, never
 * judged by, so that servers cannot move the age limit by more than the cap.
 */
function leadPastCap (readings: readonly ClockReading[], asked: number): number | undefined {
  const offsets = readings.map((r) => r.serverMs - (r.sentAt + r.receivedAt) / 2).sort((a, b) => a - b)
  const rough = Math.round(offsets[Math.floor(offsets.length / 2)] ?? 0)
  const rest = clockLead(readings.map((r) => ({ ...r, serverMs: r.serverMs - rough })), asked)
  return rest !== undefined && Math.abs(rough + rest) > MAX_LEAD_MS ? rough + rest : undefined
}

/** A lead past `MAX_LEAD_MS` that the servers here agree on, when the light client's other servers bring it the operators it needs. */
async function widerLead (readings: readonly ClockReading[], asked: readonly string[], options: FetchOptions): Promise<ClockLead | undefined> {
  if (options.otherClocks === undefined || leadPastCap(readings, readings.length) === undefined) return undefined
  const others = await options.otherClocks(asked)
  const wider = judgeClock([...readings, ...others.readings], asked.length + others.asked)
  return wider !== undefined && Math.abs(wider.ms) > MAX_LEAD_MS ? wider : undefined
}

/** What a server says about a slot: a header or a root, `none` for no block there, or why it says nothing to weigh. */
type SlotAnswer = { readonly root: string, readonly finalized?: boolean | undefined } | 'none' | 'not-finalized' | SilentServer

const isSilent = (answer: unknown): answer is SilentServer => typeof answer === 'object' && answer !== null && 'problem' in answer
const named = (answer: SlotAnswer | undefined): string | undefined => typeof answer === 'object' && 'root' in answer ? answer.root : undefined

/** The reason an attempt with too few answers gives: the one most worth telling. */
function shortfall (silent: readonly SilentServer[]): Silence {
  return (['rate-limited', 'malformed', 'cut-short'] as const).find((problem) => silent.some((s) => s.problem === problem)) ?? 'unreachable'
}

/**
 * Every beacon server is asked for its finalized header at once, and from the oldest of the heads that are close together,
 * going back at most `MAX_EPOCHS_BACK` epochs, every server is asked for the block at each epoch's first slot. A slot that
 * fewer than two operators name, whose root is in `unserved`, or that no bootstrap server serves, is passed over: such a
 * root would leave the light client failing at its first step. Any two roots for one slot, or an answer that says it is not
 * finalized, ends the attempt. `get` rejects when a server cannot be reached or answers with an error status, with
 * `NotFoundAnswer` on a 404, `RateLimited` on a 429 and `MalformedAnswer` when what came back is not JSON. The answers also
 * With `minServers: 1` and the consensus server as the only server, every check above holds of that one server alone, except that its
 * `finalized` flag is not weighed: against no other server it is the server's word about itself, and a Lodestar node sets it false on the block it names as finalized.
 * The answers also
 * say what time the servers have: when `judgeClock` takes a lead from them, the checkpoint's age is judged by their time,
 * and by this computer's otherwise.
 */
export async function fetchAgreedCheckpoint (get: BeaconGet, servers: readonly string[], consensusRpc: string, nowSeconds: number, options: FetchOptions = {}): Promise<FetchOutcome> {
  const full = [...new Set(servers)]
  const rootOnly = [...new Set(options.rootOnly ?? [])].filter((server) => !full.includes(server))
  if (full.length === 0 || operators([...full, ...rootOnly]) < (options.minServers ?? 2)) return { ok: false, problem: 'too-few-servers' }
  let expired = false
  const deadlineMs = options.deadlineMs ?? ATTEMPT_DEADLINE_MS
  const until = Date.now() + deadlineMs
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<FetchOutcome>((resolve) => {
    timer = setTimeout(() => { expired = true; resolve({ ok: false, problem: 'unreachable' }) }, deadlineMs)
  })
  try {
    return await Promise.race([walk(patient(get, () => until), full, rootOnly, consensusRpc, nowSeconds, options, () => expired), deadline])
  } finally {
    clearTimeout(timer)
  }
}

async function walk (get: BeaconGet, full: readonly string[], rootOnly: readonly string[], consensusRpc: string, localNowSeconds: number, options: FetchOptions, expired: () => boolean): Promise<FetchOutcome> {
  const unserved = options.unserved ?? new Set<string>()
  const chain = options.chain ?? CHAIN_PARAMS.mainnet
  const timeOf = (slot: number): number => slotTimestamp(slot, chain)
  const { slotsPerEpoch, maxCheckpointAgeSeconds } = chain
  // The server the light client bootstraps from is asked about every slot, listed or not.
  const beacons = [...new Set([consensusRpc, ...full])]
  const asked = [...beacons, ...rootOnly.filter((server) => !beacons.includes(server))]
  // The one server the person named is the root of trust and the only voice, so its `finalized` flag could vouch for nothing it does not already: it is not judged.
  const needed = options.minServers === 1 && operators(asked) === 1 ? 1 : 2
  const openOnly = (flags: ReadonlyArray<boolean | undefined>): boolean => needed === 2 && flags.includes(false) && !flags.includes(true)
  /** One reading of each server's clock: its first. */
  const readings = new Map<string, ClockReading>()
  const silent = new Map<string, SilentServer>()
  /** Servers Chromium refused for their certificate's dates. */
  const misdated = new Set<string>()
  const untrusted = new Set<string>()
  const ask = async (server: string, path: string, arriving?: () => void): Promise<unknown> => {
    try {
      return await get(`${server}${path}`, (reading) => { if (!readings.has(server)) readings.set(server, reading) }, arriving)
    } catch (error) {
      if (isCertificateDateError(error)) misdated.add(server)
      if (isUntrustedCertificateError(error)) untrusted.add(server)
      throw error
    }
  }
  const failed = (problem: FetchProblem, extra: { leadMs?: number } = {}): FetchOutcome => {
    // Two servers refused for their certificates' dates at once is this computer's date, not their being down.
    // Two signed by nobody trusted is a program answering in their place.
    const refusal = misdated.size >= 2 ? 'wrong-date' : untrusted.size >= 2 ? 'certificate-refused' : undefined
    const told = problem === 'unreachable' && refusal !== undefined ? refusal : problem
    return { ok: false, problem: told, ...extra, ...(silent.size > 0 && { silent: [...silent.values()] }) }
  }

  const heads = await collect<Header | 'not-finalized' | SilentServer>(full, async (server) => {
    try {
      const header = readHeader(await ask(server, FINALIZED_HEADER_PATH))
      return header === 'malformed' ? silence(server, new MalformedAnswer('not a finalized header')) : header
    } catch (error) {
      return silence(server, error)
    }
  }, (answers) => [...answers.values()].some((a) => typeof a === 'object' && 'root' in a))
  for (const server of full) {
    const answer = heads.get(server)
    if (answer === undefined) silent.set(server, { server, problem: 'unreachable', detail: 'no answer while the others gave theirs' })
    else if (isSilent(answer)) silent.set(server, answer)
  }
  if ([...heads.values()].includes('not-finalized')) return failed('not-finalized')
  const usable = [...heads].filter((entry): entry is [string, Header] => typeof entry[1] === 'object' && 'root' in entry[1])
  if (usable.length === 0) return failed(shortfall([...silent.values()]))
  // A server has been seen to set `finalized` false on the block it names as finalized: that counts only when no other says true.
  if (openOnly(usable.map(([, h]) => h.finalized))) return failed('not-finalized')
  // One slot has one block and one block one slot.
  if (usable.some(([, a]) => usable.some(([, b]) => (a.slot === b.slot) !== (a.root === b.root)))) return failed('disagree')
  // Finality moves every few minutes, so two honest servers can name different heads: the older one's epoch is one both have finalized.
  const newest = Math.max(...usable.map(([, head]) => head.slot))
  const head = Math.min(...usable.map(([, h]) => h.slot).filter((slot) => newest - slot <= MAX_EPOCHS_BACK * slotsPerEpoch))

  let nowSeconds: number | undefined
  let pastCap: number | undefined
  const refusedByDate = (problem: 'future' | 'too-old'): FetchOutcome => pastCap === undefined ? failed(problem) : failed('clock-off', { leadMs: pastCap })
  // Not waited for again: what gave no head in this attempt. What an earlier one found silent only goes last for the bootstrap.
  const unheard = new Set(silent.keys())
  const last = new Set([...unheard, ...(options.laggards ?? [])])
  const newestEpochStart = head - head % slotsPerEpoch

  for (let back = 0; back < MAX_EPOCHS_BACK && !expired(); back++) {
    const slot = newestEpochStart - back * slotsPerEpoch
    if (slot <= 0) break
    const fromHeads = usable.filter(([, h]) => h.slot === slot)
    const rootsIn = (answers: ReadonlyMap<string, SlotAnswer>): Map<string, string> => {
      const roots = new Map<string, string>(fromHeads.map(([server, h]) => [server, h.root]))
      for (const [server, answer] of answers) {
        const root = named(answer)
        if (root !== undefined) roots.set(server, root)
      }
      return roots
    }
    const agreed = (answers: ReadonlyMap<string, SlotAnswer>): boolean => {
      const roots = rootsIn(answers)
      return operators(roots.keys()) >= needed && new Set(roots.values()).size === 1
    }
    const answers = await collect<SlotAnswer>(asked, async (server) => {
      try {
        if (rootOnly.includes(server)) {
          const root = readBlockRoot(await ask(server, blockRootPath(slot)))
          if (root === 'malformed') return silence(server, new MalformedAnswer('not a block root'))
          return root === 'not-finalized' ? root : { root }
        }
        const header = readHeader(await ask(server, headerPath(slot)))
        if (header === 'malformed' || (header !== 'not-finalized' && header.slot !== slot)) return silence(server, new MalformedAnswer('not the header at this slot'))
        return header
      } catch (error) {
        return error instanceof NotFoundAnswer ? 'none' : silence(server, error)
      }
    }, agreed, unheard)

    for (const server of asked) {
      const answer = answers.get(server)
      if (isSilent(answer)) silent.set(server, answer)
      else if (answer !== undefined) silent.delete(server)
      else if (!silent.has(server)) silent.set(server, { server, problem: 'unreachable', detail: 'no answer while the others gave theirs' })
    }
    if ([...answers.values()].includes('not-finalized')) return failed('not-finalized')
    const roots = rootsIn(answers)
    if (new Set(roots.values()).size > 1) return failed('disagree')

    if (nowSeconds === undefined) {
      const heard = [...readings.values()]
      const lead = judgeClock(heard, asked.length) ?? await widerLead(heard, asked, options)
      const leadMs = lead?.ms
      if (lead !== undefined) options.onLead?.(lead)
      else pastCap = leadPastCap(heard, asked.length)
      nowSeconds = localNowSeconds + Math.round((leadMs ?? 0) / 1000)
      // A date the clock cannot explain is the servers' answer; one that a clock past the cap explains is reported as that.
      if (timeOf(head) > nowSeconds + FUTURE_TOLERANCE_SECONDS) return refusedByDate('future')
      if (nowSeconds - timeOf(head) > maxCheckpointAgeSeconds) return refusedByDate('too-old')
    }

    const [root] = roots.values()
    if (root === undefined || operators(roots.keys()) < needed) {
      // With fewer than two operators saying anything at all, an older slot would not be answered either.
      const heard = [...answers].filter(([, a]) => !isSilent(a)).map(([server]) => server)
      if (operators([...heard, ...fromHeads.map(([server]) => server)]) < needed) return failed(shortfall([...silent.values()]))
      continue
    }
    if (openOnly([...answers.values()].map((a) => typeof a === 'object' && 'root' in a ? a.finalized : undefined))) return failed('not-finalized')
    if (unserved.has(root)) continue
    // A server that has just said nothing is asked last: asked first, it is waited on for its whole time.
    const bootstraps = [...new Set([consensusRpc, ...(options.bootstrapFallbacks ?? [])])].sort((a, b) => Number(last.has(a) || silent.has(a)) - Number(last.has(b) || silent.has(b)))
    const { served, cut } = await servesBootstrap(ask, bootstraps, root, slot)
    for (const server of cut) silent.set(server.server, server)
    if (served === 'none') continue
    if (served !== 'served') {
      silent.set(served.server, served)
      // A server that sends its answer in large pieces sends nothing at all where another stops part way. It is the network that cuts them when a short answer still comes through.
      const cutShort = cut.length > 0 && (cut.length === bootstraps.length || await carriesShort(ask, rootOnly, slot))
      return failed(cutShort ? 'cut-short' : served.problem)
    }
    const timestamp = timeOf(slot)
    if (nowSeconds - timestamp > maxCheckpointAgeSeconds) return refusedByDate('too-old')
    const servers = asked.filter((server) => roots.has(server))
    return { ok: true, checkpoint: { root, slot, timestamp, servers }, ...(silent.size > 0 && { silent: [...silent.values()] }) }
  }
  return failed('no-bootstrap')
}

/** How long a server that has begun its bootstrap may have been still, when another has given the whole of it, to be taken as cut short. */
const LOOKS_CUT_MS = 1_500

interface BootstrapAnswer {
  /** `none`: one answered that it does not (a 404, or another slot). A server, with why, when the last of them said nothing. */
  readonly served: 'served' | 'none' | SilentServer
  /** Those that began it and stopped part way. */
  readonly cut: readonly SilentServer[]
}

/**
 * Whether one of `servers` serves the light client's bootstrap for `root` from `slot`: the next is asked when one gives no
 * such answer, or has given none for `BEACON_HEDGE_MS`.
 */
async function servesBootstrap (ask: (server: string, path: string, arriving?: () => void) => Promise<unknown>, servers: readonly string[], root: string, slot: number): Promise<BootstrapAnswer> {
  let refused = false
  let last: SilentServer | undefined
  const cut = new Map<string, SilentServer>()
  /** When each server's answer last grew, while it is still arriving. */
  const arrivedAt = new Map<string, number>()
  const asked = async (server: string): Promise<boolean> => {
    try {
      const body = await ask(server, bootstrapPath(root), () => { arrivedAt.set(server, performance.now()) }) as { data?: { header?: { beacon?: { slot?: unknown } } } } | null
      const served = body?.data?.header?.beacon?.slot
      if (typeof served !== 'string' || !/^\d{1,12}$/.test(served)) last = silence(server, new MalformedAnswer('a bootstrap with no slot'))
      else if (Number(served) === slot) return true
      else refused = true
    } catch (error) {
      if (error instanceof NotFoundAnswer) refused = true
      else {
        last = silence(server, error)
        if (error instanceof CutShort) cut.set(server, last)
      }
    } finally {
      arrivedAt.delete(server)
    }
    return false
  }
  if (await firstHedged(servers, asked, BEACON_HEDGE_MS)) {
    for (const [server, at] of arrivedAt) {
      if (performance.now() - at >= LOOKS_CUT_MS) cut.set(server, silence(server, new CutShort('stopped part way through the bootstrap, which another server gave whole')))
    }
    return { served: 'served', cut: [...cut.values()] }
  }
  return { served: refused || last === undefined ? 'none' : last, cut: [...cut.values()] }
}

/** Whether one of the servers that answer a block root and nothing else still does. */
async function carriesShort (ask: (server: string, path: string) => Promise<unknown>, servers: readonly string[], slot: number): Promise<boolean> {
  return await Promise.any(servers.map(async (server) => await ask(server, blockRootPath(slot)))).then(() => true, () => false)
}

/** Whether `ask` says yes of one of `servers`, asked in order: the next when the one before says no, or has said nothing for `hedgeMs`. `ask` never rejects. */
async function firstHedged (servers: readonly string[], ask: (server: string) => Promise<boolean>, hedgeMs: number): Promise<boolean> {
  return await new Promise((resolve) => {
    let next = 0
    let waiting = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let done = false
    const finish = (served: boolean): void => {
      done = true
      clearTimeout(timer)
      resolve(served)
    }
    const start = (): void => {
      clearTimeout(timer)
      const server = servers[next++]
      if (server === undefined) return
      waiting++
      // orivon:floating-ok -- `ask` never rejects
      void ask(server).then((served) => {
        waiting--
        if (done) return
        if (served) finish(true)
        else if (next < servers.length) start()
        else if (waiting === 0) finish(false)
      })
      if (next < servers.length) timer = setTimeout(start, hedgeMs)
    }
    if (servers.length === 0) finish(false)
    else start()
  })
}

/** The wait after each failure in a row, the last one repeated. */
export const BACKOFF_STEPS_MS: readonly number[] = [10_000, 30_000, 60_000, 5 * 60_000, 15 * 60_000]
export const FIRST_BACKOFF_MS = BACKOFF_STEPS_MS[0]!
export const MAX_BACKOFF_MS = BACKOFF_STEPS_MS.at(-1)!
/** A person asking again, or the network coming back, ends a wait, but no two attempts start closer together than this. */
export const HURRY_FLOOR_MS = 10_000

export interface FetcherDeps {
  /** One attempt, start to end. */
  readonly run: () => Promise<FetchOutcome>
  readonly now: () => number
  /** The wait after a first failure, doubling to the longest; `BACKOFF_STEPS_MS` when absent. */
  readonly backoff?: { readonly firstMs: number, readonly maxMs: number }
}

/** At most one attempt in flight, and after a failure none until the wait has passed: a person who keeps opening `.eth` names offline asks the servers once per wait, not once per open. */
export class CheckpointFetcher {
  private inFlight: Promise<FetchOutcome> | undefined
  /** Counts `reset`s, so that an attempt begun before one is not held against what came after it. */
  private generation = 0
  private failures = 0
  private retryAt = 0
  private startedAt = Number.NEGATIVE_INFINITY
  private last: FetchOutcome | undefined

  constructor (private readonly deps: FetcherDeps) {}

  /** Ends the wait after a failure, unless an attempt began within `HURRY_FLOOR_MS`. */
  hurry (): void {
    const since = this.deps.now() - this.startedAt
    // A negative time since means the clock was set back.
    if (since >= HURRY_FLOOR_MS || since < 0) this.retryAt = 0
  }

  /** The servers that gave nothing to weigh in the last attempt. */
  lastSilent (): readonly SilentServer[] {
    return this.last?.silent ?? []
  }

  /** The end of the wait after a failure, in epoch ms; 0 with none. */
  nextAttemptAt (): number {
    return this.retryAt
  }

  /** Whether `renew` would reach the servers now. */
  mayAttempt (): boolean {
    return this.inFlight === undefined && !this.waiting()
  }

  /** Whether an attempt is in flight. */
  get busy (): boolean {
    return this.inFlight !== undefined
  }

  /** With `clock-off` as the last failure, how far the servers said the clock is behind theirs. */
  lastLeadMs (): number | undefined {
    return this.last?.ok === false ? this.last.leadMs : undefined
  }

  /** Why the last attempt failed, until one succeeds. */
  lastProblem (): FetchProblem | undefined {
    return this.last?.ok === false ? this.last.problem : undefined
  }

  /** Forgets every failure and the wait after it: the servers asked are not the ones that failed. An attempt in flight still ends, but leaves no failure behind. */
  reset (): void {
    this.generation += 1
    this.failures = 0
    this.retryAt = 0
    this.last = undefined
  }

  /** Within the wait after a failure. A wait longer than any there is means the clock was set back, and ends it. */
  private waiting (): boolean {
    const left = this.retryAt - this.deps.now()
    return left > 0 && left <= MAX_BACKOFF_MS
  }

  /** The attempt in flight, or a new one; within the wait after a failure, that failure again. */
  async renew (): Promise<FetchOutcome> {
    if (this.inFlight !== undefined) return await this.inFlight
    if (this.last?.ok === false && this.waiting()) return this.last
    const { generation } = this
    this.startedAt = this.deps.now()
    const attempt = this.deps.run().catch((): FetchOutcome => ({ ok: false, problem: 'unreachable' }))
    this.inFlight = attempt
    try {
      const outcome = await attempt
      if (generation !== this.generation) return outcome
      this.last = outcome
      if (outcome.ok) {
        this.failures = 0
        this.retryAt = 0
      } else {
        const { backoff } = this.deps
        this.retryAt = this.deps.now() + (backoff === undefined ? BACKOFF_STEPS_MS[Math.min(this.failures, BACKOFF_STEPS_MS.length - 1)]! : Math.min(backoff.firstMs * 2 ** this.failures, backoff.maxMs))
        this.failures += 1
      }
      return outcome
    } finally {
      this.inFlight = undefined
    }
  }
}
