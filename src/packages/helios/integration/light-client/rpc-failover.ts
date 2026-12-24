// Helios takes one execution RPC and one beacon server; this gives it several
// of each. A request that fails, or answers with no usable answer, is sent to
// the next endpoint; a request that is slow is hedged by the next (a beacon
// request only while nothing at all has come back), and an endpoint that hangs
// is given up on when another is left to ask or every other has ended. When
// every endpoint has failed, and one of them in a way it may not repeat a
// moment later, the endpoints are asked once more; when one of them rate
// limited, the request waits until it is ready and asks again, for as long as
// the caller's time allows; a beacon server is instead asked again by one
// waiting request at a time (`rate-limited.ts`). An endpoint that failed is
// asked after the others until its cooldown ends, and one that rate limited is
// asked by fewer requests at once. Which endpoint answers changes nothing about
// trust: the light client checks every answer against its proofs or the sync
// committee's signatures, and never sends eth_call, so an error is never an
// execution revert worth keeping. What a beacon request counts as an answer is
// `beacon-failover.ts`.

import { GatewayHealth, retryAfterMs } from '../../../../protocols/gateways/gateway-health.js'
import type { GatewayOutcome } from '../../../../protocols/gateways/gateway-health.js'
import { Outrun, racePass } from '../../../../protocols/gateways/race.js'
import type { AttemptOutcome, PassResult } from '../../../../protocols/gateways/race.js'
import { sleepOrAbort, unlessAborted } from '../../../../protocols/resolution/timing.js'
import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'
import { RPC_AGAIN_MS, RPC_ATTEMPT_TIMEOUT_MS, RPC_HEDGE_MS, RPC_RATE_LIMIT_PATIENCE_MS } from './pace.js'
import { RATE_WAIT_MS, TURN_WAIT_MS, Turns, limitedAs, pauseBefore } from './rate-limited.js'
import { ServerPacing } from './server-pacing.js'
import type { Turn } from './server-pacing.js'

export interface FailoverTiming {
  readonly hedgeAfterMs: number
  readonly attemptTimeoutMs: number
  /** The pause before the second pass; `RPC_AGAIN_MS` when absent. */
  readonly againAfterMs?: number
  /** The longest a request waits in all for rate-limited servers to be ready again; `RPC_RATE_LIMIT_PATIENCE_MS` when absent. */
  readonly rateLimitPatienceMs?: number
  /** The time an endpoint is given in the second pass; `attemptTimeoutMs` when absent. */
  readonly againAttemptTimeoutMs?: number
}

/** An answer an endpoint gave: its status and its body. */
export interface Answered {
  readonly status: number
  readonly text: string
}

/** What sets one kind of server apart from another: what is asked of an endpoint, what counts as an answer and how long it is waited on. */
export interface ServerKind {
  /** The address asked on `endpoint` for a request the light client made to `url`. */
  readonly addressOf: (endpoint: string, url: string) => string
  /** Why an answer is not one to use; `undefined` when it is good. */
  readonly problem: (response: Response, text: string) => string | undefined
  /**
   * Present when the attempt time bounds each silence (before the headers, then between pieces of the body) and not the whole answer,
   * so that a large answer on a slow line is never dropped and fetched again. An endpoint given up on for a silence is then asked
   * last at once, for `asideMs`: a network that stops every body part way must cost one wait, not one for each request of a start.
   *
   * These answers are large and these servers limited, so a hedge is held to more: none while the endpoint asked has begun to
   * answer, to one that says it is asked too often, or to one already hedging another request; and once an endpoint begins a
   * good answer the others still silent are dropped.
   */
  readonly silence?: { readonly asideMs: number }
  /**
   * Present where an answer may be longer than a network lets through: some let each connection to a hosting company bring in about
   * 16 kB and then nothing more. An endpoint that went silent part way through an answer is then asked, for `forMs`, only for what
   * `short` says is small enough to arrive, and for the rest only when every other has failed: one wait, not one for each request.
   */
  readonly cuts?: { readonly short: (url: string) => boolean, readonly forMs: number }
  /** Whether `next` takes the place of `previous` as the answer returned when every endpoint fails; the later one always does when absent. */
  readonly replaces?: (previous: Answered, next: Answered) => boolean
  /** Whether an answer that did not pass is still good enough that asking everybody again would gain nothing. */
  readonly settled?: (answer: Answered) => boolean
  /** Hears the answer about to be returned for `url`, and which endpoints answered this request with a success, before the caller does. */
  readonly served?: (url: string, answer: Answered, answered: ReadonlySet<string>) => Promise<void>
  /** An endpoint that says it is asked too often, with no other giving a success, is waited for and asked again (`rate-limited.ts`). */
  readonly waitsOutRateLimits?: boolean
  /** The error when no endpoint answered and none said why. */
  readonly nobody: string
}

/** An execution server: the request goes to the endpoint's own address, and the answer is JSON-RPC with no error in it. */
const EXECUTION: ServerKind = { addressOf: (endpoint) => endpoint, problem: answerProblem, nobody: 'no execution RPC answered' }

/** The body as text. `heard` is called for each piece, so a caller can tell a slow body from a stopped one; the read stops when `signal` fires. */
async function readText (response: Response, signal: AbortSignal, heard: (() => void) | undefined): Promise<string> {
  if (heard === undefined || response.body === null) return await unlessAborted(response.text(), signal)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  try {
    for (;;) {
      const { done, value } = await unlessAborted(reader.read(), signal)
      if (done) return text + decoder.decode()
      heard()
      text += decoder.decode(value, { stream: true })
    }
  } catch (error) {
    reader.cancel().catch(() => {})
    throw error
  }
}

/** What `note` hears of an endpoint that was asked and did not answer within the time given. */
export const NO_ANSWER = 'did not answer in time'

/** What `note` hears of an endpoint that began an answer and then sent nothing more. */
export const CUT_SHORT = 'stopped part way through an answer'

/** Heard when an endpoint goes from being asked in order to being asked last: why, in words that follow "an execution server", and for how long. */
export type CoolingNote = (endpoint: string, why: string, forMs: number) => void

/** Why an outcome that sets an endpoint aside did so, unless the caller has words that say more. `ok` and `miss` never do. */
const COOLING_WHY: Partial<Record<GatewayOutcome['kind'], string>> = {
  timeout: NO_ANSWER,
  unreachable: 'could not be reached',
  'rate-limited': 'was rate limited',
  'server-error': 'answered with server errors'
}

/** The JSON-RPC method that puts a signed transaction on the network; `single-send.ts` is the only way it is sent on purpose. */
const BROADCAST_METHOD = 'eth_sendRawTransaction'

/** How long an attempt that is past its time and still waited on goes before it looks again at whether to give up. */
const GIVE_UP_AGAIN_MS = 500

/** The body is re-sent decoded, so the headers that described how it travelled no longer apply. */
const TRANSPORT_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding'])

/** Why an answer is not one to use, in words that carry nothing the server or the connection said: a status or a code, never a text. */
function answerProblem (response: Response, text: string): string | undefined {
  if (!response.ok) return `answered ${String(response.status)}`
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return 'answered something that is not JSON-RPC'
  }
  const answers = Array.isArray(parsed) ? parsed : [parsed]
  for (const answer of answers) {
    if (typeof answer !== 'object' || answer === null) return 'answered something that is not JSON-RPC'
    if ('error' in answer) {
      const code = (answer as { error?: { code?: unknown } }).error?.code
      return typeof code === 'number' && Number.isInteger(code) ? `answered a JSON-RPC error (code ${String(code)})` : 'answered a JSON-RPC error'
    }
  }
  return undefined
}

/** Whether a request carries a broadcast, read as text however its body travels (Helios's requests arrive as bytes). A body that cannot be read as text is no broadcast. */
function carriesBroadcast (init: RequestInit | undefined): boolean {
  const body = init?.body
  if (typeof body === 'string') return body.includes(BROADCAST_METHOD)
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(body).includes(BROADCAST_METHOD)
  if (ArrayBuffer.isView(body)) return new TextDecoder().decode(body).includes(BROADCAST_METHOD)
  return false
}

/** Whether an answer is a server's rate limit: back-pressure, to be waited out, and no failure. */
export const isRateLimit = (response: Response): boolean => response.status === 429 || (response.status === 503 && response.headers.has('retry-after'))

/** What an answer that is no good says of its server, for the endpoint's health: a rate limit, an outage, or a plain miss that cools nothing. */
function badAnswer (response: Response): GatewayOutcome {
  if (isRateLimit(response)) return { kind: 'rate-limited', retryAfterMs: retryAfterMs(response.headers.get('retry-after'), Date.now()) }
  return response.status >= 500 ? { kind: 'server-error' } : { kind: 'miss' }
}

/** Whether a server may answer differently when asked again at once: a rate limit, an outage, or an error inside an answer it did send (a load-balanced server answers from another backend). A refusal by status is the same each time. */
function mayAnswerDifferently (response: Response, outcome: GatewayOutcome): boolean {
  return outcome.kind === 'rate-limited' || outcome.kind === 'server-error' || (outcome.kind === 'miss' && response.ok)
}

/** What a failed connection says about itself that is safe to show: its code, never its message, which may quote the address. */
export function problemOf (error: unknown): string {
  const named = error as { code?: unknown, name?: unknown, message?: unknown } | null
  if (named?.name === 'TimeoutError' || (typeof named?.message === 'string' && /carried no bytes/.test(named.message))) return NO_ANSWER
  const code = typeof named?.code === 'string' ? named.code : typeof named?.message === 'string' ? /net::(ERR_[A-Z0-9_]+)/.exec(named.message)?.[1] : undefined
  return code !== undefined && /^E[A-Z0-9_]+$/.test(code) ? `could not be reached (${code})` : 'could not be reached'
}

/**
 * A fetch for Helios's one configured execution RPC (`endpoints[0]`) that
 * tries the endpoints through `racePass`: the next is asked at once when one
 * fails, and also when one has not answered within `hedgeAfterMs` (never more
 * than two at a time); the first good answer wins and the others are
 * cancelled. An endpoint that has not answered `attemptTimeoutMs` after it
 * was asked is given up on when another is still to be asked in its place, or,
 * in a pass of several, once no other attempt is still running (one waiting for
 * its turn is), since the pass cannot end while it is waited on. A lone
 * endpoint is waited on, and so are two that are both still running, bounded by
 * the caller's signal. When every one fails, the last answer to arrive is
 * returned, so the light client reports that error rather than a made-up one.
 * A pass that ends so, with at least one endpoint failing in a way it may not
 * repeat (a JSON-RPC error answer, a server error, a silence it was given up on
 * for here), is followed by one more pass over the endpoints, in the order then
 * current, after `RPC_AGAIN_MS`. An endpoint that could not be reached, that
 * refused by its status, or whose silence `fetch` itself reports earns none. A
 * pass that ends so with an endpoint having rate limited is back-pressure and
 * no failure: the request waits until the earliest of those endpoints is ready
 * and asks again, for as long as the caller's signal and `rateLimitPatienceMs`
 * allow, while a refusal that would be the same each time (a status such as
 * 403, a JSON-RPC error) is never waited on. A kind that `waitsOutRateLimits`
 * makes no such pass while an endpoint is limited: the requests for it take turns
 * and ask it again after a pause, as `rate-limited.ts` says. The caller's signal bounds every
 * pause and pass as it bounds the first. A request that carries a broadcast is
 * tried at the first endpoint alone, in one pass, and its outcome is final: a
 * second send of a signed transaction is never made here.
 *
 * Each endpoint keeps a `GatewayHealth` and a `ServerPacing` for as long as
 * this fetch lives, and a request asks the endpoints that are not cooling
 * first, in the order given, then the cooling ones (never dropped: all may
 * be cooling). An endpoint that has rate limited is asked by fewer requests
 * at once, the rest waiting for their turn, bounded by the caller's signal;
 * the time spent waiting for a turn is not time an endpoint took to answer. `cooled`
 * hears an endpoint the moment it starts cooling, once per cooldown. `note`
 * hears each endpoint's outcome as it happens: why it failed (a status or a
 * code), or `undefined` once it answers, so a caller can say which server
 * broke. An endpoint cancelled only because an earlier one answered first is
 * not a problem and is not noted; nor is one cancelled after it had begun to
 * answer.
 */
export function failoverRpc (endpoints: readonly string[], fetch: WebFetch, note: (endpoint: string, problem: string | undefined) => void = () => {}, timing: FailoverTiming = { hedgeAfterMs: RPC_HEDGE_MS, attemptTimeoutMs: RPC_ATTEMPT_TIMEOUT_MS }, cooled?: CoolingNote): WebFetch {
  return failover(endpoints, fetch, EXECUTION, note, timing, cooled)
}

/** What a caller may say beyond the list. */
export interface FailoverOptions {
  /** An endpoint to ask after the others however long ago it last failed: one found unreachable before this process began. */
  readonly heldBack?: (endpoint: string) => boolean
  /** Endpoints found, before this process began, to stop part way through a long answer. */
  readonly cutBefore?: readonly string[]
  /** The fetch for an endpoint that stopped part way: each request on a connection of its own, since the one that stopped stays open and brings nothing. */
  readonly oneConnection?: WebFetch
  /** Hears an endpoint whose answer to a request `cuts` calls long arrived whole. */
  readonly arrivedWhole?: (endpoint: string) => void
  /** Hears a hedge: `leader` had sent nothing for the hedge's delay, so `next` is asked too. */
  readonly hedged?: (leader: string, next: string) => void
}

/** What `failoverRpc` describes, over any kind of server. */
export function failover (endpoints: readonly string[], fetch: WebFetch, kind: ServerKind, note: (endpoint: string, problem: string | undefined) => void, timing: FailoverTiming, cooled?: CoolingNote, options: FailoverOptions = {}): WebFetch {
  const now = (): number => Date.now()
  const health = new Map(endpoints.map((endpoint) => [endpoint, new GatewayHealth(now)]))
  const pacing = new Map(endpoints.map((endpoint) => [endpoint, new ServerPacing()]))
  const record = (endpoint: string, outcome: GatewayOutcome, why = COOLING_WHY[outcome.kind]): void => {
    const own = health.get(endpoint)!
    const wasCooling = own.cooling()
    own.note(outcome)
    if (outcome.kind !== 'timeout') silences.delete(endpoint)
    if (outcome.kind === 'rate-limited') limitedUntil.set(endpoint, own.readyAt())
    if (!wasCooling && own.cooling() && why !== undefined) cooled?.(endpoint, why, own.readyAt() - now())
  }

  const setAside = (endpoint: string, forMs: number, why: string): void => {
    const own = health.get(endpoint)!
    const wasCooling = own.cooling()
    own.coolFor(forMs)
    if (!wasCooling) cooled?.(endpoint, why, own.readyAt() - now())
  }

  const turns = new Turns()
  /** Silences in a row, by endpoint: of those set aside, the one with fewer is asked first. */
  const silences = new Map<string, number>()
  const limitedUntil = new Map<string, number>()
  /** Endpoints that stopped part way through an answer, and until when that is held of each. */
  const cutUntil = new Map(options.cutBefore?.map((endpoint) => [endpoint, now() + (kind.cuts?.forMs ?? 0)]))
  const isCut = (endpoint: string): boolean => (cutUntil.get(endpoint) ?? 0) > now()
  /** Endpoints a hedge is out to, for any request: one at a time. */
  const hedging = new Set<string>()

  return async (url, init) => {
    const callerSignal = init?.signal ?? new AbortController().signal
    let order: string[] = []
    let started = 0
    let running = 0
    let mayDiffer = false
    let last: { readonly answer: Response, readonly said: Answered } | undefined
    const origins = new WeakMap<Response, Answered>()
    const succeeded = new Set<string>()
    /** Whether the best answer in hand did not pass and will still do. */
    const usable = (): boolean => last !== undefined && (kind.settled?.(last.said) ?? false)
    let lastError: unknown
    let attemptTimeoutMs = timing.attemptTimeoutMs
    /** The endpoints whose last answer to this request was that it is asked too often, with the wait each named. */
    const limited = new Map<string, number | undefined>()
    const long = kind.cuts !== undefined && !kind.cuts.short(url)
    const limitKey = (endpoint: string): string => limitedAs(kind.addressOf(endpoint, url))
    const failed = (reason: string): AttemptOutcome<Response> => ({ kind: 'failed', retryable: false, reason })
    /** Whether the request has more than one endpoint to ask, be it in this pass or, where the cut ones are held for the end, in the next. A broadcast has one. */
    const several = (): boolean => order.length > 1 || (kind.cuts !== undefined && endpoints.length > 1)
    /** The endpoint the pass is about to ask as a hedge. */
    let hedge: string | undefined
    /** This request's attempts under way, oldest first. */
    const flying = new Map<string, { begun: boolean, readonly outrun: () => void, readonly drop: () => void }>()
    const mayHedge = (leader: string, next: string): boolean => {
      if (flying.get(leader)?.begun === true || hedging.has(next) || (limitedUntil.get(next) ?? 0) > now() || turns.busy(limitKey(next))) return false
      hedge = next
      hedging.add(next)
      options.hedged?.(leader, next)
      return true
    }
    /** An endpoint began a good answer: the others that have sent nothing are not waited for, those asked before it as silent. */
    const dropSilent = (winner: string): void => {
      let older = true
      for (const [endpoint, other] of flying) {
        if (endpoint === winner) older = false
        else if (!other.begun) (older ? other.outrun : other.drop)()
      }
    }

    const ask = async (endpoint: string, signal: AbortSignal, turn: Turn, inTurn: boolean): Promise<AttemptOutcome<Response>> => {
      const askedAt = now()
      let headersArrived = false
      const timeout = new AbortController()
      const dropped = new AbortController()
      const self = { begun: false, outrun: () => { timeout.abort(new Outrun('another endpoint answered first')) }, drop: () => { dropped.abort() } }
      flying.set(endpoint, self)
      let timer: ReturnType<typeof setTimeout>
      // Giving up pays when another endpoint can take its place, and when this is the one attempt still running of a pass of several, which cannot end while it waits. The others may end after its time is up, so it looks again until it ends itself.
      const giveUpIfItPays = (): void => {
        // A try made in turn holds everyone behind it, so it is given up on though nobody is left to take its place.
        // Where a silence is bounded, two endpoints asked at once could otherwise wait on each other for ever.
        if (inTurn || started < order.length || (several() && (running === 1 || kind.silence !== undefined))) timeout.abort(new DOMException('no answer in time', 'TimeoutError'))
        else timer = setTimeout(giveUpIfItPays, GIVE_UP_AGAIN_MS)
      }
      // One that was silent last time is given the hedge's time, not its whole time again, where there is something better to do: an answer in hand that will do, or another that only asked to be waited for.
      const suspect = silences.has(endpoint) || options.heldBack?.(endpoint) === true
      timer = setTimeout(giveUpIfItPays, kind.silence !== undefined && (usable() || limited.size > 0) && suspect ? Math.min(attemptTimeoutMs, timing.hedgeAfterMs) : attemptTimeoutMs)
      const heard = kind.silence === undefined
        ? undefined
        : (): void => {
            clearTimeout(timer)
            timer = setTimeout(giveUpIfItPays, attemptTimeoutMs)
          }
      const attemptSignal = AbortSignal.any([signal, timeout.signal, dropped.signal])
      const noAnswer = (): AttemptOutcome<Response> => {
        if (kind.silence === undefined) record(endpoint, { kind: 'timeout' })
        else if (kind.cuts !== undefined && self.begun) {
          cutUntil.set(endpoint, now() + kind.cuts.forMs)
          // Without a connection of its own for each request, the next one would wait on the connection that stopped.
          if (options.oneConnection === undefined) setAside(endpoint, kind.silence.asideMs, CUT_SHORT)
          else cooled?.(endpoint, CUT_SHORT, kind.cuts.forMs)
          note(endpoint, CUT_SHORT)
          return failed(CUT_SHORT)
        } else {
          silences.set(endpoint, (silences.get(endpoint) ?? 0) + 1)
          setAside(endpoint, kind.silence.asideMs, NO_ANSWER)
        }
        note(endpoint, NO_ANSWER)
        return failed(NO_ANSWER)
      }
      try {
        // Stops waiting the moment the signal fires, even on a fetch that ignores it; nothing is started once it has fired, so no promise is left to reject unheard.
        attemptSignal.throwIfAborted()
        const send = isCut(endpoint) ? options.oneConnection ?? fetch : fetch
        const pending = send(kind.addressOf(endpoint, url), { ...init, signal: attemptSignal })
        let response: Response
        try {
          response = await unlessAborted(pending, attemptSignal)
        } catch (error) {
          // A fetch that ignores its signal may still deliver a response later, which nothing reads: its connection is let go.
          pending.then((late) => { late.body?.cancel().catch(() => {}) }, () => {})
          throw error
        }
        headersArrived = true
        self.begun = true
        if (kind.silence !== undefined && response.ok) dropSilent(endpoint)
        heard?.()
        // The body is read under the same signal: a server that sends its headers and stalls is as hung as one that sends nothing.
        attemptSignal.throwIfAborted()
        const text = await readText(response, attemptSignal, heard)
        const headers = [...response.headers].filter(([name]) => !TRANSPORT_HEADERS.has(name.toLowerCase()))
        const answer = new Response(text, { status: response.status, headers })
        // A constructed Response's url is empty, and Helios's HTTP client parses it: without this it stalls for good.
        Object.defineProperty(answer, 'url', { value: url })
        const said = { status: response.status, text }
        origins.set(answer, said)
        if (response.ok) succeeded.add(endpoint)
        if (last === undefined || (kind.replaces?.(last.said, said) ?? true)) last = { answer, said }
        // It arrived whole, so nothing cuts this endpoint short now.
        if (long && response.ok) {
          cutUntil.delete(endpoint)
          options.arrivedWhole?.(endpoint)
        }
        const problem = kind.problem(response, text)
        const outcome: GatewayOutcome = problem === undefined ? { kind: 'ok', latencyMs: now() - askedAt } : badAnswer(response)
        record(endpoint, outcome)
        if (outcome.kind === 'rate-limited') {
          limited.set(endpoint, outcome.retryAfterMs)
          turn.rateLimited()
        } else if (outcome.kind === 'ok') {
          turn.answered()
        }
        mayDiffer = mayDiffer || mayAnswerDifferently(response, outcome)
        note(endpoint, problem)
        return problem === undefined ? { kind: 'verified', value: answer } : failed(problem)
      } catch (error) {
        if (callerSignal.aborted) return failed('the request was cancelled')
        if (timeout.signal.aborted) {
          // A server that said nothing may answer when asked again.
          mayDiffer = true
          return noAnswer()
        }
        // Cancelled because another endpoint answered while this one, asked first, had said nothing: slow, and worth saying. One that had begun to answer, or that an earlier one outran, is no problem.
        if (signal.reason instanceof Outrun && !headersArrived) return noAnswer()
        if (signal.aborted || dropped.signal.aborted) return failed('another endpoint answered first')
        lastError = error
        const problem = problemOf(error)
        if (problem === NO_ANSWER) return noAnswer()
        record(endpoint, { kind: 'unreachable' }, problem)
        note(endpoint, problem)
        return failed(problem)
      } finally {
        clearTimeout(timer)
      }
    }

    /** Asks one endpoint once it has room for the request: a turn waited for in vain, because the request ended meanwhile, is no answer. */
    const attempt = async (endpoint: string, signal: AbortSignal, inTurn = false): Promise<AttemptOutcome<Response>> => {
      const asHedge = hedge === endpoint
      if (asHedge) hedge = undefined
      // A request made while others wait out this endpoint's limit comes after them, not between their tries.
      if (kind.waitsOutRateLimits === true && !inTurn) {
        try {
          await unlessAborted(turns.clear(limitKey(endpoint)), signal)
        } catch {
          if (asHedge) hedging.delete(endpoint)
          return failed('the request was cancelled')
        }
      }
      limited.delete(endpoint)
      started++
      running++
      try {
        return await pacing.get(endpoint)!.run(async (turn) => await ask(endpoint, signal, turn, inTurn), signal)
      } catch (error) {
        if (!signal.aborted) throw error
        return failed(callerSignal.aborted ? 'the request was cancelled' : 'another endpoint answered first')
      } finally {
        running--
        flying.delete(endpoint)
        if (asHedge) hedging.delete(endpoint)
      }
    }

    const pass = async (among: readonly string[]): Promise<PassResult<Response>> => {
      limited.clear()
      // An endpoint with requests waiting out its limit goes after one that is only cooling: asking it means joining that line.
      // Of those set aside, the one that failed most softly is first: one asked too often before a silent one, and that by how often in a row.
      const rank = (endpoint: string): number => {
        if (kind.waitsOutRateLimits === true && turns.busy(limitKey(endpoint))) return Number.MAX_SAFE_INTEGER
        if (options.heldBack?.(endpoint) === true) return Number.MAX_SAFE_INTEGER - 1
        return health.get(endpoint)!.cooling() ? 1 + (silences.get(endpoint) ?? 0) : 0
      }
      order = carriesBroadcast(init) ? endpoints.slice(0, 1) : [...among].sort((a, b) => rank(a) - rank(b))
      started = 0
      return await racePass(order, attempt, timing.hedgeAfterMs, callerSignal, undefined, kind.silence === undefined ? undefined : mayHedge)
    }

    /** Asks the limited endpoints again, after a pause each time, until one answers something else or the wait is up. */
    const waitOut = async (): Promise<PassResult<Response> | undefined> => {
      const asked = now()
      return await turns.take(limitKey(limited.keys().next().value!), callerSignal, async () => {
        const deadline = Math.max(asked + RATE_WAIT_MS, now() + TURN_WAIT_MS)
        for (let refusals = 0; limited.size > 0; refusals++) {
          const [endpoint, retryAfter] = [...limited][refusals % limited.size]!
          const pause = pauseBefore(retryAfter, refusals)
          if (now() + pause > deadline) return undefined
          await sleepOrAbort(pause, callerSignal)
          callerSignal.throwIfAborted()
          const outcome = await attempt(endpoint, callerSignal, true)
          callerSignal.throwIfAborted()
          if (outcome.kind === 'verified') return outcome
        }
        return undefined
      })
    }

    const againAfterMs = timing.againAfterMs ?? RPC_AGAIN_MS
    const patienceEnds = now() + (timing.rateLimitPatienceMs ?? RPC_RATE_LIMIT_PATIENCE_MS)
    /** When the earliest of the endpoints that rate limited the last pass is ready, or now when none cools any longer. */
    const readyAt = (): number => Math.min(...[...limited.keys()].map((endpoint) => health.get(endpoint)!.cooling() ? health.get(endpoint)!.readyAt() : now()))
    const held = long ? endpoints.filter(isCut) : []
    let result = await pass(held.length === endpoints.length ? endpoints : endpoints.filter((endpoint) => !held.includes(endpoint)))
    // The one place an endpoint is sent the same request again: a broadcast, which must never be sent twice, is ruled out here, and from the hedge by its order of one.
    // A server waited out in turns is left to `waitOut`: another pass would ask it again at once, and a silent one beside it would hold that wait back.
    const waits = (): boolean => kind.waitsOutRateLimits === true && limited.size > 0
    if (result.kind === 'exhausted' && held.length > 0 && held.length < endpoints.length && !waits() && !callerSignal.aborted) result = await pass(held)
    for (let passes = 1; result.kind === 'exhausted' && !callerSignal.aborted && !carriesBroadcast(init) && !waits() && !usable(); passes++) {
      // A rate limit is back-pressure and is waited out until the servers say they are ready; any other failure that may not repeat earns one more pass.
      const waitMs = limited.size > 0 ? Math.max(againAfterMs, readyAt() - now()) : passes === 1 && mayDiffer ? againAfterMs : undefined
      if (waitMs === undefined || (limited.size > 0 && now() + waitMs > patienceEnds)) break
      await sleepOrAbort(waitMs, callerSignal)
      callerSignal.throwIfAborted()
      attemptTimeoutMs = timing.againAttemptTimeoutMs ?? timing.attemptTimeoutMs
      result = await pass(endpoints)
    }
    const handOver = async (answer: Response): Promise<Response> => {
      const from = origins.get(answer)
      if (from !== undefined) await kind.served?.(url, from, succeeded)
      return answer
    }
    const success = last !== undefined && last.answer.ok
    if (waits() && result.kind === 'exhausted' && !success) result = await waitOut() ?? result
    if (result.kind === 'verified') return await handOver(result.value)
    if (result.kind === 'fatal') throw result.error
    if (last !== undefined) return await handOver(last.answer)
    throw lastError instanceof Error ? lastError : new Error(kind.nobody)
  }
}
