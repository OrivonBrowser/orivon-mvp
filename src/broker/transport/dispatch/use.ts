// use.request / use.call / use.cancel, split out of ../ipc.ts's dispatch() switch -- see ./id.ts's header for the seam this
// and its siblings share. The rules these three enforce are in ../README.md section Design notes.

import type { CodeGrantAnswer, CodeGrantCaller, CodeGrantPlan, HeldUseAnswer, UseAuthorization, UseCall, UseCtx, UseRouter } from '../../use-contracts.js'
import { fail, isOrivonErrorLike } from '../../errors.js'
import type { Broker } from '../../broker-contracts.js'
import { isUseCallParams, isUseCancelParams, isUseNextParams, isUseRequestParams, answerRuleBroken } from '../use-validation.js'
import type { UseCallParams, UseRequestParams } from '../use-validation.js'
import type { ControlMethod } from '../ipc-validation.js'
import type { ControlEvent, PortTransport } from '../relay/port-transport.js'
import { armIn } from '../../../standards/call-context.js'
import { principalKind } from '../../policy/principal.js'
import { senderCaller } from '../sender-caller.js'
import { cancelOpenStream, nextOfStream, openStream } from './use-stream.js'

/** The `use.*` slice of `ControlMethod` -- see ./app.ts's own `AppControlMethod` for why this is derived rather than retyped. */
export type UseControlMethod = Extract<ControlMethod, `use.${string}`>

export async function dispatchUse (
  broker: Broker,
  origin: string,
  method: UseControlMethod,
  requestId: string,
  payload: unknown,
  ctx: UseCtx | undefined,
  event: ControlEvent,
  transport: PortTransport | undefined,
  abandoned: AbortSignal,
  cancelled: AbortSignal | undefined,
  windowForSender?: (sender: unknown) => unknown
): Promise<unknown> {
  // Built once, from the sending WebContents: the question is drawn in this page's tab, and an answer is recorded only while the page is still there.
  const caller = senderCaller(event, windowForSender)
  switch (method) {
    case 'use.request': {
      if (!isUseRequestParams(payload)) throw fail('invalid', 'use.request requires { codes: string[], groups?: string[] }')
      return await logged(origin, method, payload.codes.map(named).join(','), [abandoned, cancelled], async () => await request(broker, origin, payload, ctx, event.senderFrame, caller, abandoned))
    }
    case 'use.call': {
      if (!isUseCallParams(payload)) throw fail('invalid', 'use.call requires { code: string, fn: string, args: unknown[] }')
      return await logged(origin, method, askedOf(payload), [abandoned, cancelled], async () => await call(broker, origin, payload, ctx, abandoned, cancelled, caller, event.sender.id))
    }
    case 'use.stream': {
      if (!isUseCallParams(payload)) throw fail('invalid', 'use.stream requires { code: string, fn: string, args: unknown[] }')
      return await logged(origin, method, askedOf(payload), [abandoned, cancelled], async () => await openStream(broker, origin, requestId, payload, ctx, abandoned, cancelled, caller, event.senderFrame, event.sender.id))
    }
    case 'use.next': {
      if (!isUseNextParams(payload)) throw fail('invalid', 'use.next requires { requestId: string }')
      return await nextOfStream(origin, payload, event.senderFrame)
    }
    case 'use.cancel': {
      if (!isUseCancelParams(payload)) throw fail('invalid', 'use.cancel requires { requestId: string }')
      if (event.senderFrame !== null) transport?.uses.cancel(event.senderFrame, origin, payload.requestId)
      cancelOpenStream(origin, payload.requestId, event.senderFrame)
      return undefined
    }
    default: {
      // Exhaustiveness check, same reasoning and shape as ./id.ts's own.
      const unrouted: never = method
      throw fail('internal', `unrouted use control method: ${unrouted as string}`)
    }
  }
}

/** The most of a code or a function name, and of an error's message, that a log line carries. */
const LOGGED_NAME = 64
const LOGGED_MESSAGE = 300
const clipped = (text: string, most: number): string => text.length > most ? `${text.slice(0, most)}...` : text
const named = (text: string): string => clipped(text, LOGGED_NAME)
const askedOf = (params: UseCallParams): string => `${named(params.code)}.${named(params.fn)}`

/**
 * Who a log line names as the asker: one of Orivon's own callers by its name, any other by its kind alone (`site`, `extension`, `integration`). The
 * origin of a page is a site the person visited, which a report names to nobody, and the report's address pass keeps a loopback address and its port
 * whole, so a line that carried the origin would name a site on this computer.
 */
const askerOf = (origin: string): string => {
  const kind = principalKind(origin)
  return kind === 'internal' ? origin : kind ?? 'site'
}

/**
 * Runs one `use.request`, `use.call` or `use.stream` of a page. When it fails, main's log gets one line naming who asked (`askerOf`), the method, what
 * was asked and the error, so a report of a call that failed can say which one and why; nothing the page passed beyond the names, no address and no
 * result. A failure of a request the page withdrew or ran out of time on (`ends`) is not written, and the error goes on unchanged.
 */
async function logged<T> (origin: string, method: UseControlMethod, asked: string, ends: ReadonlyArray<AbortSignal | undefined>, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (!ends.some((signal) => signal?.aborted === true)) {
      const code = isOrivonErrorLike(error) ? error.code : 'internal'
      const message = error instanceof Error ? error.message.replace(/[\p{Cc}\s]+/gu, ' ') : 'not an error'
      console.error(`[use] ${askerOf(origin)} ${method} ${asked} failed: ${code}: ${clipped(message, LOGGED_MESSAGE)}`)
    }
    throw error
  }
}

/** The principals each frame has a question open for, so a page cannot queue questions behind the person's answer. A frame can outlive its document, so the place belongs to a frame and the principal that asked. */
const asking = new WeakMap<object, Set<string>>()

/** Takes the one place a frame has for a principal's open question; `limit` while it holds it. The release frees it once the asker has settled. */
export function openQuestion (frame: object | null, principal: string): () => void {
  if (frame === null) throw fail('denied', 'no authenticated origin for this frame')
  const held = asking.get(frame) ?? new Set<string>()
  if (held.has(principal)) throw fail('limit', 'a question is already open for this page')
  held.add(principal)
  asking.set(frame, held)
  return () => { held.delete(principal) }
}

/**
 * Asks once for every code that needs it and records the answer, then returns the plan it was made from. Nothing is learned from a
 * provider before the person answers. One frame has one question open at a time, and holds its place until the asker settles
 * even when the request's own budget has run out, so the asker must settle when `abandoned` aborts. An answer is recorded only
 * if the page that asked is still on its origin when it arrives: a person who answered looking at another page granted nothing.
 * A fresh Not now is `denied`, and after it nothing more is asked of the visit. An extension is never asked here: it asked for its
 * codes at install. `orivon.pay` asks for its right through this too (./pay.ts), so the question is the same one.
 */
export async function askForCodes (broker: Broker, origin: string, params: UseRequestParams, ctx: UseCtx | undefined, frame: object | null, caller: CodeGrantCaller, abandoned: AbortSignal): Promise<CodeGrantPlan> {
  const plan = broker.use.plan(origin, params.codes, params.groups)
  let justGranted: CodeGrantAnswer['groups'] = []
  if (plan.unasked && principalKind(origin) !== 'extension') {
    const ask = ctx?.askCodeGrant
    if (ask === undefined) throw fail('unavailable', 'this browser cannot ask for a standard right now')
    const release = openQuestion(frame, plan.origin)
    let answer: CodeGrantAnswer
    try {
      answer = await ask(origin, plan, caller, abandoned)
    } catch (error) {
      throw isOrivonErrorLike(error) ? error : fail('unavailable', 'the question was not answered')
    } finally {
      release()
    }
    if (!caller.stillOn(origin)) throw fail('closed', 'the page that asked has left')
    broker.use.grant(origin, plan, answer, { declineLeftOff: true, ...(answer.givenUnder === undefined ? {} : { givenUnder: answer.givenUnder }) })
    if (answer.decision === 'not-now') throw fail('denied', 'the request was declined')
    justGranted = answer.groups
  }
  if (principalKind(origin) !== 'extension') await askHeldAgain(broker, plan.origin, origin, params, ctx, frame, caller, abandoned, justGranted)
  return plan
}

/**
 * A code the person gave while the site's files were checked is asked about again when a page that came over plain HTTP asks for it: that page
 * is one anyone on the path could have written. Main says whether there is anything to ask (`needed`), which costs no question place; the
 * question takes the frame's place as any other does. A refusal answers as a Not now does, and a code taken back is not asked about again
 * this visit, so a page cannot ask until the person gives in. What the question of this very request just granted is left out: the person saw it
 * in this tab a moment ago. A page door's call asks it too, for a grant already held (./door.ts).
 */
export async function askHeldAgain (broker: Broker, principal: string, origin: string, params: UseRequestParams, ctx: UseCtx | undefined, frame: object | null, caller: CodeGrantCaller, abandoned: AbortSignal, justGranted: CodeGrantAnswer['groups'] = []): Promise<void> {
  const held = ctx?.heldUse
  if (held === undefined || !held.needed(origin, caller, params.codes, params.groups, justGranted)) return
  const release = openQuestion(frame, principal)
  let answer: HeldUseAnswer
  try {
    answer = await held.ask(origin, params.codes, params.groups, caller, abandoned, justGranted)
  } catch (error) {
    throw isOrivonErrorLike(error) ? error : fail('unavailable', 'the question was not answered')
  } finally {
    release()
  }
  if (!caller.stillOn(origin)) throw fail('closed', 'the page that asked has left')
  for (const code of answer.takenBack) {
    if (answer.refused || !broker.use.granted(origin).some((grant) => grant.code === code)) broker.use.declineFor(origin, code)
  }
  if (answer.refused) throw fail('denied', 'the request was declined')
}

/**
 * Answers one entry per code asked, in order, after `askForCodes`. A code that has no handle for any reason (nobody defines it, nobody
 * provides it, or the person already declined it) is `null`, the same for all three, so a repeat tells a page nothing a first answer did not.
 */
export async function request (broker: Broker, origin: string, params: UseRequestParams, ctx: UseCtx | undefined, frame: object | null, caller: CodeGrantCaller, abandoned: AbortSignal): Promise<unknown> {
  if (params.ask === false && !heldAsIs(broker, origin, params, ctx, caller)) return params.codes.map(() => null)
  const plan = await askForCodes(broker, origin, params, ctx, frame, caller, abandoned)
  const router = ctx?.standards?.useRouter
  await providersDecided(broker, origin, params, router, plan.origin, abandoned)
  return params.codes.map((code) => broker.use.handleFor(origin, code, {
    provided: router?.hasProvider(code, plan.origin) === true,
    ...(params.groups === undefined ? {} : { groups: params.groups })
  }))
}

/**
 * A code the page was granted that no provider answers yet, while a provider of it is being decided (a provider's rows may be read at start, so a restored page that asks at load finds it
 * only once that first read ends), is waited for once, so the page is given its handle and not `null`. The wait ends with the decision or with the request itself (`abandoned`: its own
 * time, or its page leaving), and adds no time of its own. A code the page was not granted (never asked, declined, or a group it did not name) is answered `null` at once and never asked
 * about, so how long a request takes tells a page nothing about what is installed; a code nothing is deciding for is not waited for either.
 */
async function providersDecided (broker: Broker, origin: string, params: UseRequestParams, router: UseRouter | undefined, caller: string, abandoned: AbortSignal): Promise<void> {
  if (router?.settling === undefined || abandoned.aborted) return
  const held = broker.use.granted(origin)
  const waits: { readonly code: string, readonly decided: Promise<void> }[] = []
  for (const code of params.codes) {
    if (router.hasProvider(code, caller) || !held.some((grant) => grant.code === code && (params.groups === undefined || params.groups.includes(grant.group)))) continue
    const decided = router.settling(code)
    if (decided !== undefined) waits.push({ code, decided })
  }
  if (waits.length === 0) return
  const began = Date.now()
  await new Promise<void>((resolve) => {
    // Whichever end comes first settles the wait and lets the other go: a request abandoned while its providers are still being decided leaves nothing of itself on their promises.
    let end: (() => void) | undefined = () => { abandoned.removeEventListener('abort', onAbort); end = undefined; resolve() }
    const onAbort = (): void => { end?.() }
    abandoned.addEventListener('abort', onAbort, { once: true })
    void Promise.allSettled(waits.map((wait) => wait.decided)).then(() => { end?.() }) // orivon:floating-ok -- allSettled never rejects, and `end` only resolves
  })
  // For the report: the codes the request waited for and how the wait ended, never the asker, and never a code a site defined, which names the site that defined it.
  console.warn(`[use] a request of ${waits.map((wait) => named(wait.code)).join(',')} found no provider while its providers were being decided, and waited ${String(Date.now() - began)} ms: ${abandoned.aborted ? 'its time ran out or its page left' : 'they were decided'}`)
}

/**
 * Whether a request that asks nothing may be answered from the ledger: no code of it is waiting for the person's first answer, and no grant
 * it would hand out is one the person is asked about again. Reads the ledger and never writes it, so a request that is refused here leaves the
 * site exactly as it was and a loud request after it asks as it would have.
 */
function heldAsIs (broker: Broker, origin: string, params: UseRequestParams, ctx: UseCtx | undefined, caller: CodeGrantCaller): boolean {
  const plan = broker.use.plan(origin, params.codes, params.groups)
  if (plan.unasked && principalKind(origin) !== 'extension') return false
  return ctx?.heldUse?.needed(origin, caller, params.codes, params.groups, []) !== true
}

/** The call a page's `use.call` or `use.stream` makes: the principal, depth and deadline are the broker's, and the page that asked goes along for the browser's own providers. */
export function pageCall (authorization: UseAuthorization, params: UseCallParams, caller: CodeGrantCaller, sender: number | undefined): UseCall {
  return {
    caller: authorization.caller, depth: 1, deadlineAt: authorization.deadlineAt, code: params.code, fn: params.fn, args: [...params.args],
    page: { contents: () => caller.contents?.(), stillOn: caller.stillOn },
    ...(sender === undefined ? {} : { sender })
  }
}

/**
 * One call to a granted function. The caller is the principal the broker derived from the sending frame, the depth is the
 * page's own call, and the deadline is the one `authorize` computed from the module: nothing in the payload sets any of them.
 * The tab that sent it goes with the call, built from the sending WebContents, for the browser's own providers (`partiesOf`), and so does that WebContents' id, which the chain's reads follow to the tab's tunnel choice.
 * The in-flight slot is held until the answer, a cancel, a revoke of its group, or the deadline, whichever comes first, even if the router never answers.
 */
export async function call (
  broker: Broker,
  origin: string,
  params: UseCallParams,
  ctx: UseCtx | undefined,
  abandoned: AbortSignal,
  cancelled: AbortSignal | undefined,
  caller: CodeGrantCaller,
  sender?: number
): Promise<unknown> {
  const authorization = broker.use.authorize(origin, params.code, params.fn, params.args)
  try {
    const router = ctx?.standards?.useRouter
    if (router === undefined) throw fail('unavailable', 'this browser holds no standards')
    const routed = pageCall(authorization, params, caller, sender)
    let value: unknown
    try {
      value = await untilEnded(authorization.deadlineAt - Date.now(), [abandoned, cancelled, authorization.signal], async (stop) => await router.call(routed, stop))
    } catch (error) {
      // A call withdrawn because its group was taken away is refused as every call of that group now is, not as one the page gave up.
      if (!authorization.stillGranted()) throw fail('denied', 'this code is not granted to this caller')
      throw error
    }
    if (!authorization.stillGranted()) throw fail('denied', 'this code is not granted to this caller')
    if (!broker.use.checkResult(params.code, params.fn, value)) throw fail('unavailable', `${params.fn}: the answer did not have the shape the standard defines`)
    if (answerRuleBroken(params.code, params.fn, value)) throw fail('invalid', `${params.fn}: the answer must set exactly one of its fields`)
    return value
  } finally {
    authorization.release()
  }
}

/**
 * Runs `work` with a signal that aborts at the deadline or when any of `ends` does, and settles with the first of its
 * answer, `timeout` at the deadline and `closed` on a withdrawal -- so the caller's slot is freed even by a router that
 * ignores its signal. A call with no deadline passes `Infinity` for `remainingMs` (a `NO_DEADLINE` less the time now), and
 * no timer is armed for it: only `ends` and the work itself end it.
 */
export async function untilEnded (remainingMs: number, ends: ReadonlyArray<AbortSignal | undefined>, work: (stop: AbortSignal) => Promise<unknown>): Promise<unknown> {
  const controller = new AbortController()
  const cleanup: Array<() => void> = []
  const ended = new Promise<never>((_resolve, reject) => {
    const end = (error: Error): void => { reject(error); controller.abort() }
    const timer = armIn(remainingMs, () => { end(fail('timeout', 'the call passed its deadline')) })
    timer?.unref()
    cleanup.push(() => { clearTimeout(timer) })
    for (const signal of ends) {
      if (signal === undefined) continue
      const withdrawn = (): void => { end(fail('closed', 'the call was withdrawn')) }
      if (signal.aborted) withdrawn()
      else {
        signal.addEventListener('abort', withdrawn, { once: true })
        cleanup.push(() => { signal.removeEventListener('abort', withdrawn) })
      }
    }
  })
  void ended.catch(() => {})
  try {
    return await Promise.race([work(controller.signal), ended])
  } finally {
    for (const undo of cleanup) undo()
  }
}
