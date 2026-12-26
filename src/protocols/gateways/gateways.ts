// Trustless gateways, scheduled by health: cooling gateways are skipped,
// and each keeps its own concurrency limit so a hung one cannot starve the
// others. They are trusted for availability only: every byte they send is
// checked by the caller before use.

import { PartitionSlots } from './partition-slots.js'
import type { SlotClaim } from '../resolution/slots.js'
import { Outrun } from './race.js'
import { GatewayHealth, retryAfterMs } from './gateway-health.js'
import type { GatewayOutcome } from './gateway-health.js'
import { DIRECT_ROUTE } from '../route-pace.js'
import type { RoutePace } from '../route-pace.js'
import { StallClock } from './stall.js'
import type { StallReason } from './stall.js'

export type Fetch = (url: string, init: { readonly method?: 'GET' | 'HEAD', readonly headers: Readonly<Record<string, string>>, readonly signal: AbortSignal }) => Promise<Response>

let received: () => void = () => {}

/** `listener` hears of each arrival of body bytes from a request a source answered with success, in the context of the request that reads them. */
export function hearReceived (listener: () => void): void {
  received = listener
}

/** A hedge waits this many times a gateway's typical answer before asking another. */
const HEDGE_LATENCY_FACTOR = 3
/** The shortest hedge delay: below it, ordinary jitter would double every request. */
export const MIN_HEDGE_DELAY_MS = 500

export interface PoolOptions {
  /** A source that sends a bad answer sits out this long instead of for the rest of the session: for a node on this computer, which a restart can make send one truncated answer, and which the person cannot replace by choosing another. */
  readonly lieQuarantineMs?: number
  /** A 5xx is the source's final answer, not a sign it is unwell: for a local node, which answers 502 or 504 once its own lookup has found nothing, and which asking again would only make search again. */
  readonly serverErrorsAreAnswers?: boolean
  /** A refused connection is the source's final answer, not a sign it is unwell: for a local node, which is then not running, and which a wait does not start. It is neither cooled for nor asked again after a pause (`SourceNotRunning`). */
  readonly refusalIsAnswer?: boolean
  /** The route this pool's requests travel: how long a request may take to its first byte, and a body go without one. Direct when unset. */
  readonly route?: RoutePace
  /** The most of one gateway's slots the requests of one partition hold while they are not answered, so a partition whose requests hang cannot keep every other partition's from starting; answered ones may borrow free slots. A request made for no partition is never held to it; unset, none is. */
  readonly partitionShare?: number
  /** The share is the most a partition ever holds, answered or not: no free slot is lent to it. */
  readonly partitionShareFixed?: boolean
}

export class GatewayPool {
  private readonly dropped = new Set<string>()
  /** Where each resource was forged, and until when each of those gateways is not asked: `Infinity` for one dropped. */
  private readonly forged = new Map<string, Map<string, number>>()
  private readonly health = new Map<string, GatewayHealth>()
  private readonly slots = new Map<string, PartitionSlots>()

  constructor (
    private readonly gateways: readonly string[],
    perGatewayConcurrency: number,
    private readonly clock: () => number = Date.now,
    private readonly options: PoolOptions = {}
  ) {
    if (gateways.length === 0) throw new Error('no gateway configured')
    for (const gateway of gateways) {
      this.health.set(gateway, new GatewayHealth(clock))
      this.slots.set(gateway, new PartitionSlots(perGatewayConcurrency, options.partitionShare, options.partitionShareFixed !== true))
    }
  }

  now (): number {
    return this.clock()
  }

  get route (): RoutePace {
    return this.options.route ?? DIRECT_ROUTE
  }

  /** Gateways still in use, in order of preference -- cooling or not. */
  /** Every address this pool was made with, dropped ones included. */
  sources (): readonly string[] {
    return this.gateways
  }

  usable (): string[] {
    return this.gateways.filter((g) => !this.dropped.has(g))
  }

  /** Usable AND not cooling right now, a gateway with a free slot first --
   * spreading load across gateways rather than piling onto the first
   * configured one whenever more than one can take a request immediately. */
  candidates (): string[] {
    const askable = this.usable().filter((g) => !this.health.get(g)!.cooling())
    const free: string[] = []
    const busy: string[] = []
    for (const gateway of askable) (this.slots.get(gateway)!.free ? free : busy).push(gateway)
    return [...free, ...busy]
  }

  /** When the soonest cooling-down usable gateway is worth asking again --
   * meaningful only once `candidates()` is empty. `undefined` when nothing
   * is usable at all (every gateway has been dropped for lying). */
  nextReadyAt (): number | undefined {
    const usable = this.usable()
    if (usable.length === 0) return undefined
    return Math.min(...usable.map((g) => this.health.get(g)!.readyAt()))
  }

  /** When `gateway` is worth asking again; a time already past when it is not cooling. */
  readyAt (gateway: string): number {
    return this.health.get(gateway)?.readyAt() ?? 0
  }

  /**
   * How long to wait for `gateway` before asking another as well: a few times what it typically takes, or, while it has
   * never answered, what the fastest gateway typically takes -- a gateway that stalls on what it lacks costs a moment,
   * not `maxMs` per block. Never under `MIN_HEDGE_DELAY_MS`, never over `maxMs`, and `maxMs` before any gateway answered.
   */
  hedgeDelay (gateway: string, maxMs: number): number {
    const known = this.usable().map((g) => this.health.get(g)!.typicalLatencyMs()).filter((ms): ms is number => ms !== undefined)
    const typical = this.health.get(gateway)?.typicalLatencyMs() ?? (known.length === 0 ? undefined : Math.min(...known))
    const patience = this.route.wait(maxMs)
    if (typical === undefined) return patience
    return Math.min(patience, Math.max(MIN_HEDGE_DELAY_MS, HEDGE_LATENCY_FACTOR * typical))
  }

  /** For the rest of this session: a gateway that sent one bad block is not asked again. `resource` is what it forged, when that is known. */
  drop (gateway: string, resource?: string): void {
    this.dropped.add(gateway)
    this.remember(gateway, resource, Infinity)
  }

  /** Whether a 5xx from a source is its answer that it does not have the content, to be neither retried nor cooled for. */
  get serverErrorsAreAnswers (): boolean {
    return this.options.serverErrorsAreAnswers === true
  }

  /** Whether a refused connection to a source is its final answer that it is not running, to be neither cooled for nor waited out. */
  get refusalIsAnswer (): boolean {
    return this.options.refusalIsAnswer === true
  }

  /** `gateway` sent bytes that failed the check of `resource`: dropped for the session, or sat out for the pool's `lieQuarantineMs`. */
  refuse (gateway: string, resource?: string): void {
    if (this.options.lieQuarantineMs === undefined) this.drop(gateway, resource)
    else this.quarantine(gateway, this.options.lieQuarantineMs, resource)
  }

  /** Not asked for `ms`: for a source that must come back after sending one bad answer, a restarted local node among them. `resource` is what it forged, when that is known. */
  quarantine (gateway: string, ms: number, resource?: string): void {
    this.health.get(gateway)?.coolFor(ms)
    this.remember(gateway, resource, this.clock() + ms)
  }

  /**
   * Whether a gateway that is not asked for `resource` any more sent bytes that failed its check, and no gateway has sent bytes that passed it
   * since. A read of it that no gateway answers is then the forgery's, whichever of the gateways left it ends on: it must not read as
   * a resource nobody holds because of when it was asked.
   */
  forgedAbout (resource: string): boolean {
    return this.forgersOf(resource).length > 0
  }

  /** The gateways `forgedAbout` speaks of. */
  forgersOf (resource: string): readonly string[] {
    const now = this.clock()
    return [...this.forged.get(resource) ?? []].filter(([, until]) => until > now).map(([gateway]) => gateway)
  }

  /**
   * Whether every gateway still in use sent bytes that failed the check of `resource` and sits out for it now. A read of it has nobody left to ask but gateways just caught forging it, so
   * waiting for one to come back is waiting to be told what the first read was told: it ends `unverifiable` at once. A gateway cooling for any other reason, or one that forged another
   * resource, is still waited for.
   */
  everyGatewaySitsOutFor (resource: string): boolean {
    const by = this.forged.get(resource)
    if (by === undefined) return false
    const now = this.clock()
    const usable = this.usable()
    return usable.length > 0 && usable.every((gateway) => (by.get(gateway) ?? 0) > now)
  }

  /** `resource` passed its check: that a gateway failed it once says nothing of a later read that finds no gateway to answer. */
  verified (resource: string): void {
    this.forged.delete(resource)
  }

  private remember (gateway: string, resource: string | undefined, until: number): void {
    if (resource === undefined) return
    const now = this.clock()
    for (const [kept, by] of this.forged) {
      for (const [other, end] of by) if (end <= now) by.delete(other)
      if (by.size === 0) this.forged.delete(kept)
    }
    const by = this.forged.get(resource) ?? new Map<string, number>()
    by.set(gateway, until)
    this.forged.set(resource, by)
  }

  /** Records an outcome that was not a lie (a lie goes through `drop`
   * directly) -- rate limits, outages and timeouts cool the gateway down;
   * a miss or a plain success do not. */
  note (gateway: string, outcome: GatewayOutcome): void {
    this.health.get(gateway)?.note(outcome)
  }

  /** Whether a request made of `gateway` now would wait for one of its slots. */
  wouldQueue (gateway: string): boolean {
    return this.slots.get(gateway)?.free === false
  }

  /** Runs `task` in `gateway`'s own slot, once fewer than its own
   * concurrency limit are already running against it -- never a global
   * limit shared with every other gateway, which is exactly what would let
   * one hung gateway starve the rest. When the pool has a `partitionShare`,
   * a task made for `partition` is also held to it until its requests are
   * answered, so one partition's hung tasks leave slots for the others.
   * `claim` is what the task waits as: one behind gives way to one in front. */
  async withSlot<T> (gateway: string, task: () => Promise<T>, signal?: AbortSignal, partition?: string, claim?: SlotClaim): Promise<T> {
    const slots = this.slots.get(gateway)
    if (slots === undefined) throw new Error(`${gateway} is not a configured gateway`)
    return await slots.run(task, signal, partition, claim)
  }
}

export class TooLarge extends Error {
  override readonly name = 'TooLarge'
}

/** What a fetch throws when the gateway answered with a redirect it is never allowed to follow. */
export class RedirectRefused extends Error {
  override readonly name = 'RedirectRefused'
}

/** The whole body, or TooLarge as soon as it passes `max` bytes, without reading further. */
export async function readCapped (response: Response, max: number, onProgress: () => void = () => {}): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max) {
    await response.body?.cancel()
    throw new TooLarge(`declared ${String(declared)} bytes, over ${String(max)}`)
  }
  if (response.body === null) return new Uint8Array()
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    onProgress()
    total += value.length
    if (total > max) {
      await reader.cancel()
      throw new TooLarge(`over ${String(max)} bytes`)
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

/** How one request to one gateway failed: a `GatewayOutcome` recorded
 * against it, or `cancelled`, which never is (the caller stopped wanting the
 * answer, which says nothing about the gateway). */
type RecordedFailure = Exclude<GatewayOutcome, { readonly kind: 'ok' }>
export type GatewayFailureOutcome = RecordedFailure | { readonly kind: 'cancelled' }

/** Shared by block fetches and name-record lookups, so a 429 backs a gateway off
 * the same way whoever asked. */
export class GatewayFailure extends Error {
  override readonly name = 'GatewayFailure'
  /**
   * @param status the HTTP status of an answer that was not a success, when there was one
   * @param refused the connection was refused and the pool takes that as the source's answer (`PoolOptions.refusalIsAnswer`): nothing was noted against the source
   */
  constructor (readonly outcome: GatewayFailureOutcome, message: string, readonly status?: number, readonly refused = false) {
    super(message)
  }
}

/** How a refused connection reads in what a `fetch` throws: the errno or its name in a `code` or `platformCode`, or in the words of the error or of its `cause`. */
const REFUSED_WORDS = /\b(ECONNREFUSED|ERR_CONNECTION_REFUSED)\b/
/** How deep the causes of an error are read for a refusal. */
const CAUSES_READ = 4

/**
 * Whether `error`, as a `fetch` throws it, says the connection was refused: nothing listens at the address. A page's `fetch` over the browser's own sockets throws
 * `TypeError('Failed to fetch')` and names the refusal only in its `cause` (`orivon: connection to <host> failed (ECONNREFUSED: ...)`); Node's throws `TypeError('fetch failed')`
 * with the errno in the `code` of its cause; Chromium's network stack words it `net::ERR_CONNECTION_REFUSED`.
 */
export function connectionRefused (error: unknown): boolean {
  let link = error
  for (let depth = 0; depth < CAUSES_READ && typeof link === 'object' && link !== null; depth++) {
    const { code, platformCode, message, cause } = link as { code?: unknown, platformCode?: unknown, message?: unknown, cause?: unknown }
    if (code === 'ECONNREFUSED' || platformCode === 'ECONNREFUSED') return true
    if (typeof message === 'string' && REFUSED_WORDS.test(message)) return true
    link = cause
  }
  return false
}

/** Statuses a gateway answers while it is the one that is unwell, as opposed to not having the block. */
const SERVER_ERRORS: ReadonlySet<number> = new Set([500, 502, 503, 504])

const CANCELLED = 'the caller no longer needs this attempt'

/** What a stopped transfer says of why: which of its three clocks ran out. */
function stalled (reason: StallReason): string {
  return reason === 'first-byte' ? 'sent nothing in time' : reason === 'stall' ? 'stopped sending' : 'took too long overall'
}

function message (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export interface GatewayRequest {
  readonly url: string
  readonly accept: string
  /** How long the answer's first byte may take on a direct connection; the pool's route stretches it. */
  readonly timeoutMs: number
  /** The most the body may hold: with the route's pace it bounds the whole transfer, so a source that trickles for ever still ends. */
  readonly maxBytes: number
  /** The partition the request is made for, whose share of the gateway's slots it takes (`PoolOptions.partitionShare`). */
  readonly partition?: string
  /** An extra request whose outcome says nothing about the gateway: it is not noted, so its failure cools nothing and its time sets no hedge or route pace. */
  readonly unnoted?: boolean
  /** What the request waits for its gateway's slot as; in front when absent. */
  readonly claim?: SlotClaim | undefined
}

/**
 * Fetches `req.url` from `gateway`, in its own slot, and reads the response
 * with `read` -- classifying whatever happens into a `GatewayOutcome`
 * before it reaches the caller, and recording it against the gateway
 * (`pool.note`) so the next `candidates()` call reflects it. Throws
 * `GatewayFailure`, never anything else, so a caller racing several of
 * these never has to catch two different shapes of error. `signal`
 * aborting (the caller no longer needs this attempt, e.g. its sibling in a
 * hedge already won) is `{ kind: 'cancelled' }` and is NOT recorded against
 * the gateway -- it says nothing about how the gateway is doing -- except
 * when the reason is `Outrun` and no headers had arrived: a gateway that
 * had the head start and sent nothing is noted as a timeout. A request that
 * waited for its slot had a head start only once it has been out for
 * `MIN_HEDGE_DELAY_MS`.
 */
export async function askGateway<T> (
  pool: GatewayPool,
  fetch: Fetch,
  gateway: string,
  req: GatewayRequest,
  read: (response: Response, progress: () => void) => Promise<T>,
  signal: AbortSignal
): Promise<T> {
  const queued = pool.wouldQueue(gateway)
  return await pool.withSlot(gateway, async () => {
    const startedAt = pool.now()
    const note = (outcome: GatewayOutcome): void => { if (req.unnoted !== true) pool.note(gateway, outcome) }
    // A request fails when it stops moving (no first byte in the route's time, or a body that goes quiet), never
    // because a clock written for a fast connection ran out while bytes were still arriving.
    const { route } = pool
    const clock = new StallClock({ firstByteMs: route.firstWait(req.timeoutMs), stallMs: route.stallMs(), capMs: route.firstWait(req.timeoutMs) + route.transferMs(req.maxBytes) })
    try {
      let response: Response
      try {
        response = await fetch(req.url, { headers: { accept: req.accept }, signal: AbortSignal.any([signal, clock.signal]) })
      } catch (error) {
        if (signal.aborted) {
          // A request let out of a slot's queue a moment ago had no head start on the one that beat it.
          if (signal.reason instanceof Outrun && (!queued || pool.now() - startedAt >= MIN_HEDGE_DELAY_MS)) note({ kind: 'timeout' })
          throw new GatewayFailure({ kind: 'cancelled' }, CANCELLED)
        }
        // A redirect is how some gateways refuse a single item (a content filter): it says nothing about
        // the gateway being up, so it must not cool it for the next item.
        const outcome: RecordedFailure = error instanceof RedirectRefused ? { kind: 'miss' } : { kind: clock.signal.aborted ? 'timeout' : 'unreachable' }
        const refused = pool.refusalIsAnswer && outcome.kind === 'unreachable' && connectionRefused(error)
        if (!refused) note(outcome)
        throw new GatewayFailure(outcome, `${gateway}: ${clock.reason === undefined ? message(error) : `${stalled(clock.reason)} (${message(error)})`}`, undefined, refused)
      }
      clock.progress()
      const retryAfter = response.headers.get('retry-after')
      if (response.status === 429 || (response.status === 503 && retryAfter !== null)) {
        await response.body?.cancel()
        const outcome: RecordedFailure = { kind: 'rate-limited', retryAfterMs: retryAfterMs(retryAfter, pool.now()) }
        note(outcome)
        throw new GatewayFailure(outcome, `${gateway} answered ${String(response.status)}`)
      }
      if (!response.ok) {
        await response.body?.cancel()
        const outcome: RecordedFailure = SERVER_ERRORS.has(response.status) && !pool.serverErrorsAreAnswers ? { kind: 'server-error' } : { kind: 'miss' }
        note(outcome)
        throw new GatewayFailure(outcome, `${gateway} answered ${String(response.status)}`, response.status)
      }
      if (req.unnoted !== true) route.observeFirstByte(pool.now() - startedAt)
      try {
        const value = await read(response, () => { clock.progress(); received() })
        note({ kind: 'ok', latencyMs: pool.now() - startedAt })
        return value
      } catch (error) {
        // A hedge loser abandoned mid-body lands here as an abort too, and
        // must not cool down an honest gateway for losing a race.
        if (signal.aborted) throw new GatewayFailure({ kind: 'cancelled' }, CANCELLED)
        // TooLarge is the gateway sending something outside the block/record
        // spec, not an outage; anything else is a body that broke mid-read.
        const outcome: RecordedFailure = error instanceof TooLarge ? { kind: 'miss' } : { kind: clock.signal.aborted ? 'timeout' : 'unreachable' }
        note(outcome)
        throw new GatewayFailure(outcome, `${gateway}: ${clock.reason === undefined ? message(error) : `${stalled(clock.reason)} (${message(error)})`}`)
      }
    } finally {
      clock.finish()
    }
  }, signal, req.partition, req.claim)
}
