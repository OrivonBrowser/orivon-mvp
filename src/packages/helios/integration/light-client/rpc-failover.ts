// Helios takes one execution RPC; this gives it several. A JSON-RPC request
// that fails, or answers with an error, is sent to the next endpoint; one that
// is slow is hedged by the next, and one that hangs is given up on when
// another is left to ask or every other has ended. When every endpoint has
// failed, and one of them in a way it may not repeat a moment later, the
// endpoints are asked once more; when one of them rate limited, the request
// waits until it is ready and asks again, for as long as the caller's time
// allows. An endpoint that failed is asked after the others until its cooldown
// ends, and one that rate limited is asked by fewer requests at once. Which
// endpoint answers changes nothing about trust: the light client checks every
// answer against its proofs, and never sends eth_call, so an error is never an
// execution revert worth keeping.

import { GatewayHealth, retryAfterMs } from '../../../../protocols/gateways/gateway-health.js'
import type { GatewayOutcome } from '../../../../protocols/gateways/gateway-health.js'
import { Outrun, racePass } from '../../../../protocols/gateways/race.js'
import type { AttemptOutcome, PassResult } from '../../../../protocols/gateways/race.js'
import { sleepOrAbort, unlessAborted } from '../../../../protocols/resolution/timing.js'
import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'
import { RPC_AGAIN_MS, RPC_ATTEMPT_TIMEOUT_MS, RPC_HEDGE_MS, RPC_RATE_LIMIT_PATIENCE_MS } from './pace.js'
import { ServerPacing } from './server-pacing.js'
import type { Turn } from './server-pacing.js'

export interface FailoverTiming {
  readonly hedgeAfterMs: number
  readonly attemptTimeoutMs: number
  /** The pause before the second pass; `RPC_AGAIN_MS` when absent. */
  readonly againAfterMs?: number
  /** The longest a request waits in all for rate-limited servers to be ready again; `RPC_RATE_LIMIT_PATIENCE_MS` when absent. */
  readonly rateLimitPatienceMs?: number
}

/** What `note` hears of an endpoint that was asked and did not answer within the time given. */
export const NO_ANSWER = 'did not answer in time'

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
 * 403, a JSON-RPC error) is never waited on. The caller's signal bounds every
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
  const now = (): number => Date.now()
  const health = new Map(endpoints.map((endpoint) => [endpoint, new GatewayHealth(now)]))
  const pacing = new Map(endpoints.map((endpoint) => [endpoint, new ServerPacing()]))
  const record = (endpoint: string, outcome: GatewayOutcome, why = COOLING_WHY[outcome.kind]): void => {
    const own = health.get(endpoint)!
    const wasCooling = own.cooling()
    own.note(outcome)
    if (!wasCooling && own.cooling() && why !== undefined) cooled?.(endpoint, why, own.readyAt() - now())
  }

  return async (url, init) => {
    const callerSignal = init?.signal ?? new AbortController().signal
    let order: string[] = []
    let started = 0
    let running = 0
    let mayDiffer = false
    /** The endpoints that rate limited the pass that ran last. */
    const rateLimited = new Set<string>()
    let last: Response | undefined
    let lastError: unknown
    const failed = (reason: string): AttemptOutcome<Response> => ({ kind: 'failed', retryable: false, reason })

    const ask = async (endpoint: string, signal: AbortSignal, turn: Turn): Promise<AttemptOutcome<Response>> => {
      const askedAt = now()
      let headersArrived = false
      const timeout = new AbortController()
      let timer: ReturnType<typeof setTimeout>
      // Giving up pays when another endpoint can take its place, and when this is the one attempt still running of a pass of several, which cannot end while it waits. The others may end after its time is up, so it looks again until it ends itself.
      const giveUpIfItPays = (): void => {
        if (started < order.length || (order.length > 1 && running === 1)) timeout.abort(new DOMException('no answer in time', 'TimeoutError'))
        else timer = setTimeout(giveUpIfItPays, GIVE_UP_AGAIN_MS)
      }
      timer = setTimeout(giveUpIfItPays, timing.attemptTimeoutMs)
      const attemptSignal = AbortSignal.any([signal, timeout.signal])
      const noAnswer = (): AttemptOutcome<Response> => {
        record(endpoint, { kind: 'timeout' })
        note(endpoint, NO_ANSWER)
        return failed(NO_ANSWER)
      }
      try {
        // Stops waiting the moment the signal fires, even on a fetch that ignores it; nothing is started once it has fired, so no promise is left to reject unheard.
        attemptSignal.throwIfAborted()
        const pending = fetch(endpoint, { ...init, signal: attemptSignal })
        let response: Response
        try {
          response = await unlessAborted(pending, attemptSignal)
        } catch (error) {
          // A fetch that ignores its signal may still deliver a response later, which nothing reads: its connection is let go.
          pending.then((late) => { late.body?.cancel().catch(() => {}) }, () => {})
          throw error
        }
        headersArrived = true
        // The body is read under the same signal: a server that sends its headers and stalls is as hung as one that sends nothing.
        attemptSignal.throwIfAborted()
        const text = await unlessAborted(response.text(), attemptSignal)
        const headers = [...response.headers].filter(([name]) => !TRANSPORT_HEADERS.has(name.toLowerCase()))
        const answer = new Response(text, { status: response.status, headers })
        // A constructed Response's url is empty, and Helios's HTTP client parses it: without this it stalls for good.
        Object.defineProperty(answer, 'url', { value: url })
        last = answer
        const problem = answerProblem(response, text)
        const outcome: GatewayOutcome = problem === undefined ? { kind: 'ok', latencyMs: now() - askedAt } : badAnswer(response)
        record(endpoint, outcome)
        if (outcome.kind === 'rate-limited') {
          rateLimited.add(endpoint)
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
        if (signal.aborted) return failed('another endpoint answered first')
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
    const attempt = async (endpoint: string, signal: AbortSignal): Promise<AttemptOutcome<Response>> => {
      started++
      running++
      try {
        return await pacing.get(endpoint)!.run(async (turn) => await ask(endpoint, signal, turn), signal)
      } catch (error) {
        if (!signal.aborted) throw error
        return failed(callerSignal.aborted ? 'the request was cancelled' : 'another endpoint answered first')
      } finally {
        running--
      }
    }

    const pass = async (): Promise<PassResult<Response>> => {
      rateLimited.clear()
      order = carriesBroadcast(init) ? endpoints.slice(0, 1) : [...endpoints.filter((endpoint) => !health.get(endpoint)!.cooling()), ...endpoints.filter((endpoint) => health.get(endpoint)!.cooling())]
      started = 0
      return await racePass(order, attempt, timing.hedgeAfterMs, callerSignal)
    }

    const againAfterMs = timing.againAfterMs ?? RPC_AGAIN_MS
    const patienceEnds = now() + (timing.rateLimitPatienceMs ?? RPC_RATE_LIMIT_PATIENCE_MS)
    /** When the earliest of the endpoints that rate limited the last pass is ready, or now when none cools any longer. */
    const readyAt = (): number => Math.min(...[...rateLimited].map((endpoint) => health.get(endpoint)!.cooling() ? health.get(endpoint)!.readyAt() : now()))
    let result = await pass()
    // The one place an endpoint is sent the same request again: a broadcast, which must never be sent twice, is ruled out here, and from the hedge by its order of one.
    for (let passes = 1; result.kind === 'exhausted' && !callerSignal.aborted && !carriesBroadcast(init); passes++) {
      // A rate limit is back-pressure and is waited out until the servers say they are ready; any other failure that may not repeat earns one more pass.
      const waitMs = rateLimited.size > 0 ? Math.max(againAfterMs, readyAt() - now()) : passes === 1 && mayDiffer ? againAfterMs : undefined
      if (waitMs === undefined || (rateLimited.size > 0 && now() + waitMs > patienceEnds)) break
      await sleepOrAbort(waitMs, callerSignal)
      callerSignal.throwIfAborted()
      result = await pass()
    }
    if (result.kind === 'verified') return result.value
    if (result.kind === 'fatal') throw result.error
    if (last !== undefined) return last
    throw lastError instanceof Error ? lastError : new Error('no execution RPC answered')
  }
}
