// Routes one call of a standard code to the provider that answers it: the person's order for the code, the
// providers of a keyed call's namespace, the core's own providers for a code the core answers. A page's call and
// the browser's own call take different doors: only `callInternal` reaches a browser-only function, and the
// router the broker holds has no way to make one. The router never tells a caller which provider answered.

import { fail, isOrivonErrorLike } from '../../broker/errors.js'
import { isInternalPrincipal, parsePrincipal, type Principal } from '../../broker/policy/principal.js'
import { answerRuleBroken } from '../../broker/transport/use-validation.js'
import { USE_LIMITS, type OrivonErrorCode } from '../../contracts/index.js'
import { MAX_CALL_DEPTH, NO_DEADLINE, armDeadline, hasDeadline, nested, topLevel, type CallContext } from '../../standards/call-context.js'
import { streamChecker } from '../../standards/call-shape.js'
import { isStreamResult, type FunctionSpec, type StandardModule } from '../../standards/module-format.js'
import type { ProvedAnswer, RoutedStream, UseCall } from '../../broker/use-contracts.js'
import type { ConfirmedSource } from '../../standards/registry.js'
import type { ProofAsk } from '../../integrations/host-protocol.js'
import { nestedLines, type LineSink } from '../../integrations/progress-line.js'
import { noteRefusedCall, noteWrongForm } from './answer-form-notes.js'
import { hear, type Mark } from './answer-mark.js'
import { answersAlone, checkedAnswer, handedArguments, namespaceOf, refusedArguments, startLookupCount } from './call-rules.js'
import { createAdmission, lackingProvider } from './admission.js'
import { answeredRefusal, confirmedCall } from './confirmed-call.js'
import { scanSourceOf, type AskScanFunction } from './confirm-each-call/scan-source.js'
import { addressHeld, isAddressHeld, providerCrashed, unreadableAnswer } from './error-marks.js'
import { wordsSaid } from './failure-words.js'
import { pageInvalidWords, pageLimitWords } from './page-words.js'
import { BUCKET_CAPACITY, REFILL_PER_SECOND, createRateBuckets } from './rate-buckets.js'
import { createProviderWork, type TrackedCall } from './provider-work.js'
import { abandonedAs, wordsFor } from './router-words.js'
import type { CodeProvider, InternalCallOptions, ProviderContext, StandardRouter, StandardRouterOptions, StreamingUseRouter } from './router-types.js'
import { openStream, replayFirst } from './stream-session.js'
import { startMetering, type MeteredCall } from './use-metering.js'
import { paymentWalk } from './who-pays.js'
import { isTunnelKind } from '../route/route-state.js'
import { createTunnelLackLine } from './tunnel-lack-line.js'

export { BUCKET_CAPACITY, REFILL_PER_SECOND }
export { addressHeld, isAddressHeld, isProviderCrash, isUnreadableAnswer, providerCrashed, unreadableAnswer } from './error-marks.js'
export type { CodeProvider, InternalCallOptions, ProviderContext, ProviderStream, ProviderTable, ServedParties, StandardRouter, StandardRouterOptions, StreamingUseRouter } from './router-types.js'

/** A deadline shorter than this says nothing against the provider that missed it: a nested call near the end of its chain has little time left. */
export const MIN_BUDGET_TO_STRIKE_MS = 1_000
/** A timer may fire this much before the clock reads its moment; an answer that came earlier than the deadline by more is not a miss. */
const CLOCK_SLACK_MS = 5

/** Whether `provider` answers the functions of `group` of the module `moduleCode`. */
export function answersGroup (provider: CodeProvider, moduleCode: string, group: string): boolean {
  const groups = provider.groups !== undefined && Object.hasOwn(provider.groups, moduleCode) ? provider.groups[moduleCode] : undefined
  return groups === undefined || groups.includes(group)
}

const FORWARDED: ReadonlySet<string> = new Set<OrivonErrorCode>(['unavailable', 'timeout', 'denied', 'limit', 'invalid', 'closed'])

/**
 * The browser's own calls that serve a page the person asked to open (`CallLane`) are counted apart from its other calls to the same provider, up to
 * this many beside `USE_LIMITS.inFlightPerCode`, so lookups made for a page's own files or a site's calls cannot leave the person's page without a
 * place. Provisional: eight pages the person opens at once is more than one person does; a measured burst of tabs restored at start would settle it.
 */
export const PAGE_LANE_IN_FLIGHT = 8

interface Declared {
  readonly moduleCode: string
  readonly group: string
  readonly keyed: boolean
  /** The deadline the function declares; undefined for a function of an Account that declares none, which the browser sets no time for. */
  readonly deadlineMs: number | undefined
  readonly spec: FunctionSpec
  /** The function streams its result. */
  readonly streams: boolean
}

interface Admitted {
  readonly module: StandardModule
  readonly found: Declared
  readonly list: readonly CodeProvider[]
  readonly heldKey: string
  /** How many calls may be in flight under `heldKey`. */
  readonly heldLimit: number
  /** Set for a call of a metered function by a holder of a grant: what it used is counted against that grant's budget. */
  readonly metered: MeteredCall | null
}

export function createStandardRouter ({ registry, providers, now, tracker, outcomes, budgets, askSpent, confirmEach, fallbackToPerRequest, followsNoOffchain, noteLookup, say }: StandardRouterOptions): StandardRouter {
  const { take } = createRateBuckets(now)
  /** What a call refused for a figure a site spent needs to put it to the person. */
  const asking = { budgets, askSpent, now }
  const lackingTunnel = createTunnelLackLine(say)
  const admittedAfter = createAdmission({ ...asking, providers, say })
  /** The full context of each one handed to a provider, so a nested call finds the caller and the party the provider never saw. */
  const parents = new WeakMap<ProviderContext, CallContext>()
  /** The contexts handed out for a call that came through `callInternal`. */
  const internals = new WeakSet<ProviderContext>()
  /** Where the lines of the provider a context was handed to go: the chain's step as it is for the first call, under the provider's own name for a call made inside it. */
  const sinks = new WeakMap<ProviderContext, LineSink>()
  /** Who is told of the work a provider has not ended, by the context of the call that asked it. */
  const watchers = new WeakMap<CallContext, (ended: Promise<void>) => void>()
  /** Provider calls whose work has not ended, per principal and code, and the calls in flight by the principal that made them (what `cancelCallsOf` ends). */
  const { hold, count: running, track, cancel } = createProviderWork(now)

  function declared (code: string, fn: string): Declared | null {
    const module = registry.lookup(code)
    if (module === null || !Object.hasOwn(module.functions, fn) || !registry.functionsFor(code).includes(fn)) return null
    const spec = module.functions[fn]
    return spec === undefined ? null : { moduleCode: module.code, group: spec.group, keyed: module.keyedBy !== undefined && spec.args.some((arg) => arg.name === module.keyedBy?.arg), deadlineMs: spec.deadlineMs, spec, streams: isStreamResult(spec.result) }
  }

  /** The providers a call of `group` of `code` walks, in the order to ask them: the core's own for a coreAnswered group, else the person's rows with a test build's stand-ins at their turns. A call and the question whether anything answers it read this one list. */
  function tableFor (code: string, moduleCode: string, group: string, caller: Principal | undefined): readonly CodeProvider[] {
    return registry.isCoreAnswered(code, group) ? providers.coreFor(moduleCode) : providers.walkFor?.(moduleCode, caller) ?? providers.providersFor(moduleCode, caller)
  }

  /** The providers that may answer this call, in the order to ask them. */
  function candidates (caller: Principal, code: string, fn: string, args: readonly unknown[], moduleCode: string, group: string, keyed: boolean, only: string | undefined): readonly CodeProvider[] {
    const walked = tableFor(code, moduleCode, group, caller)
    // A call that names its provider asks that row: a test build's stand-in takes its turn in a walk, never the place of a row that is asked by name (a resolver of several namespaces is named for one the stand-in does not serve).
    const table = only === undefined || registry.isCoreAnswered(code, group) || walked.some((provider) => provider.id === only) ? walked : providers.providersFor(moduleCode, caller)
    let key: string | null = null
    let byNamespace = false
    if (keyed) {
      const routing = registry.keyOf(code, fn, args)
      if (routing === null) throw fail('invalid', wordsFor('invalid'))
      byNamespace = routing.kind === 'namespace'
      key = byNamespace ? namespaceOf(routing.value) : routing.value.toLowerCase()
      if (key === null) throw fail('invalid', wordsFor('invalid'))
    }
    return table.filter((provider) =>
      provider.codes.includes(moduleCode) &&
      answersGroup(provider, moduleCode, group) &&
      (only === undefined || provider.id === only) &&
      // The row of `*` serves every name no group of its own covers: only a call that names it (`only`) is for it, so a call that walks the table never reaches it for a name of another group. A key that is no namespace is never `*`.
      (key === null || provider.keys === undefined || provider.keys.some((served) => served.toLowerCase() === key || (only !== undefined && byNamespace && served === '*')))
    )
  }

  /** Waits for `work`, the deadline or the end of interest, whichever comes first; a call with no deadline waits for the first and the last. */
  function settle (work: Promise<unknown>, context: CallContext, controller: AbortController, abandoned: AbortSignal): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      const cleanup = (): void => {
        clearTimeout(timer)
        abandoned.removeEventListener('abort', onAbandoned)
      }
      const stop = (code: OrivonErrorCode): void => {
        cleanup()
        controller.abort()
        reject(fail(code, wordsFor(code)))
      }
      const onAbandoned = (): void => { stop('closed') }
      const timer = armDeadline(context.deadlineAt, now(), () => { stop('timeout') })
      abandoned.addEventListener('abort', onAbandoned, { once: true })
      void work.then(
        (value) => { cleanup(); resolve(value) },
        (error: unknown) => { cleanup(); reject(error) }
      )
    })
  }

  function unreachable (error: unknown): OrivonErrorCode {
    const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
    return typeof code === 'string' && FORWARDED.has(code) ? code as OrivonErrorCode : 'unavailable'
  }

  /** Everything a call checks and takes before any provider is asked: depth, time, the function and its arguments, the door, the bucket, the providers, the key its in-flight count is held under. */
  function admit (principal: Principal, code: string, fn: string, args: readonly unknown[], context: CallContext, abandoned: AbortSignal, internal: boolean, streaming: boolean, only: string | undefined, proof?: ProofAsk): Admitted {
    if (context.depth > MAX_CALL_DEPTH) throw fail('limit', wordsFor('limit'))
    if (context.deadlineAt <= now()) throw fail('timeout', wordsFor('timeout'))
    if (abandoned.aborted) throw streaming ? abandonedAs(abandoned) : fail('closed', wordsFor('closed'))
    const module = registry.lookup(code)
    if (module === null) throw fail('unavailable', wordsFor('unavailable'))
    const found = declared(code, fn)
    if (found === null) throw fail('invalid', `${fn} is not a function of this code`)
    if (found.streams !== streaming) throw fail('invalid', `${fn} ${streaming ? 'does not stream its result' : 'streams its result: ask for it as a stream'}`)
    // A stream has no single answer to prove.
    if (proof !== undefined && found.streams) throw fail('invalid', `${fn} streams its result: it has no single answer to prove`)
    const shape = registry.checkCall(code, fn, args)
    if (!shape.ok) throw fail('invalid', `${fn}: ${shape.reason}`)
    const refused = refusedArguments(found.moduleCode, fn, args)
    if (refused !== null) throw fail('invalid', `${fn}: ${refused}`)
    if (!internal && registry.isBrowserOnly(code, found.group)) throw fail('denied', wordsFor('denied'))
    // A page is metered by who it is; the browser's own call by the request it serves, so one page cannot drive unmetered work
    // to the person's node and the browser's other work does not share its bucket. A call that serves no request is not metered.
    // An integration's call that serves a request is metered by the chain's root as well, or one site looping lookups through a
    // resolver would empty the bucket every other site's nested reads through that resolver need.
    const rooted = !internal && context.onBehalfOf !== undefined && parsePrincipal(principal)?.kind === 'integration' ? `${context.onBehalfOf}\n` : ''
    const meter = internal ? (context.onBehalfOf === undefined ? null : `internal\n${principal}\n${context.onBehalfOf}\n${found.moduleCode}`) : `page\n${principal}\n${rooted}${found.moduleCode}`
    if (meter !== null && !take(meter, found.moduleCode, internal || rooted !== '')) throw fail('limit', wordsFor('limit'))
    // Before any provider is asked, and before the lack of one is known: a page whose budget is spent is told so whoever could have answered.
    const counting = internal ? null : registry.meterFor(code, fn)
    const metered = counting === null ? null : startMetering({ source: budgets?.(), meter: counting, principal, root: rooted === '' ? undefined : context.onBehalfOf, code, group: found.group, spec: found.spec, args, unavailable: () => fail('unavailable', wordsFor('unavailable')) })
    const asked = candidates(principal, code, fn, args, found.moduleCode, found.group, found.keyed, only)
    // A chain that serves the load of a website in a tunnel's profile is asked only of the providers that hold such a call to the tunnel.
    const list = context.tunnel === undefined ? asked : asked.filter((provider) => provider.servesTunnel === true)
    if (list.length === 0) {
      if (asked.length > 0 && isTunnelKind(context.tunnel)) lackingTunnel(found.moduleCode, context.tunnel)
      const none = fail('unavailable', wordsFor('unavailable'))
      throw asked.length === 0 ? lackingProvider(none, found.moduleCode) : none
    }
    // A cancel and a timeout end the wait, not necessarily the provider's work, so the work is counted until it ends: the limit on
    // calls in flight then bounds the work that can be started, not only the calls being waited for. The browser's own calls are
    // counted by principal and code, whatever request each serves, because a page can drive an internal caller (a payment or a
    // signing sheet) and the requests are as many as the page makes them.
    const inLane = internal && context.lane === 'page'
    const heldKey = internal ? `internal\n${principal}\n${only ?? ''}\n${found.moduleCode}${inLane ? '\nlane page' : ''}` : `page\n${principal}\n${rooted}${found.moduleCode}`
    return { module, found, list, heldKey, heldLimit: inLane ? PAGE_LANE_IN_FLIGHT : USE_LIMITS.inFlightPerCode, metered }
  }

  /**
   * What a provider that failed or ran out of time before it answered means for the walk: the miss is recorded when it came at the deadline,
   * and the walk goes on only for `unavailable`. Returns to go on, with the words the provider said for it (`failure-words.ts`) if the walk ends
   * unavailable; throws to end the call.
   */
  function afterMiss (error: unknown, provider: CodeProvider, asked: number, deadlineAt: number, abandoned: AbortSignal, streaming: boolean): string | undefined {
    if (abandoned.aborted) throw streaming ? abandonedAs(abandoned) : fail('closed', wordsFor('closed'))
    const kind = unreachable(error)
    // An adapter that gave up at the deadline answers `unavailable` as often as the router's own timer wins the race to `timeout`: both are a miss.
    // A refusal that came well before the deadline is not: a node that refuses a bad request is answering well, whatever code the refusal wears.
    // A call with no deadline has none to miss: its provider may take as long as the person at the Account's device does, and is never counted as failing for it.
    const late = hasDeadline(deadlineAt) && (kind === 'timeout' || kind === 'unavailable') && now() + CLOCK_SLACK_MS >= deadlineAt
    if (late && deadlineAt - asked >= MIN_BUDGET_TO_STRIKE_MS) outcomes?.()?.missed(provider.id, asked)
    if (late && kind === 'unavailable') throw fail('timeout', wordsFor('timeout'))
    // A provider that said why it ended the call (`failedSaying`) is told as it said it. A page may also be told how to narrow a log query that cannot be answered, or why a server refused its transaction, in the few words of `page-words.ts`; any other `limit` or `invalid` reads as every one does.
    if (kind !== 'unavailable') {
      const refusal = fail(kind, wordsSaid(error) ?? (kind === 'limit' ? pageLimitWords(error) : kind === 'invalid' ? pageInvalidWords(error) : undefined) ?? wordsFor(kind))
      throw kind === 'limit' && isAddressHeld(error) ? addressHeld(refusal) : refusal
    }
    return wordsSaid(error)
  }

  /** The context a provider is handed, which the router can trace back to the call it serves. */
  function handOut (context: CallContext, deadlineAt: number, internal: boolean, provider: CodeProvider, mark?: Mark, proof?: ProofAsk): { handed: ProviderContext, controller: AbortController } {
    const controller = new AbortController()
    const handed: ProviderContext = { depth: context.depth, deadlineAt, signal: controller.signal, ...(context.lane === undefined ? {} : { lane: context.lane }), prove: (block) => { hear(mark, block) }, ...(proof === undefined ? {} : { proof }), ...(context.row === undefined ? {} : { row: context.row }), ...(context.otherRecords === undefined ? {} : { otherRecords: context.otherRecords }), ...(context.hostAsked === undefined ? {} : { hostAsked: context.hostAsked }) }
    parents.set(handed, context)
    // The first call of a chain says its lines to the step as they are; a provider answering a call made inside it says them under its own name.
    if (context.lines !== undefined) sinks.set(handed, context.depth <= 1 ? context.lines : nestedLines(context.lines, provider.name))
    if (internal) internals.add(handed)
    return { handed, controller }
  }

  /**
   * Asks `provider`, the one that will answer a marked call, a function of the browser-only group that holds what the call publishes, for the check before publishing: as the call's own
   * parties (the same caller, root and tab, so the page names the same space), past the site's grants and its call bucket, which only a function a site may call is held to. Each read is
   * held to the function's own time and the call's, and its answer to the function's shape. A provider that does not answer that group is `unavailable`: the check then reads nothing.
   */
  function scanReader (provider: CodeProvider, code: string, moduleCode: string, source: ConfirmedSource, context: CallContext): AskScanFunction {
    return async (fn, scanArgs, signal) => {
      const shape = registry.checkCall(code, fn, scanArgs)
      if (!shape.ok || !answersGroup(provider, moduleCode, source.group)) throw fail(shape.ok ? 'unavailable' : 'invalid', wordsFor(shape.ok ? 'unavailable' : 'invalid'))
      const own = declared(code, fn)
      const started = now()
      if (own === null || own.streams || context.deadlineAt <= started) throw fail(context.deadlineAt <= started ? 'timeout' : 'unavailable', wordsFor(context.deadlineAt <= started ? 'timeout' : 'unavailable'))
      const reading: CallContext = { ...context, deadlineAt: Math.min(context.deadlineAt, started + (own.deadlineMs ?? USE_LIMITS.maxCallMs)) }
      const { handed, controller } = handOut(reading, reading.deadlineAt, false, provider)
      const work = new Promise<unknown>((resolve) => { resolve(provider.call(moduleCode, fn, scanArgs, handed)) })
      const value = await settle(work, reading, controller, signal)
      if (!registry.checkResult(code, fn, value).ok) throw fail('unavailable', wordsFor('unavailable'))
      return value
    }
  }

  async function route (principal: Principal, code: string, fn: string, args: readonly unknown[], context: CallContext, asker: AbortSignal, internal: boolean, only?: string, proof?: ProofAsk): Promise<unknown> {
    const tracked = track(principal, asker)
    try {
      return await routeWalk(principal, code, fn, args, context, tracked.signal, internal, only, proof)
    } finally {
      tracked.release()
    }
  }

  async function routeWalk (principal: Principal, code: string, fn: string, args: readonly unknown[], context: CallContext, abandoned: AbortSignal, internal: boolean, only?: string, proof?: ProofAsk): Promise<unknown> {
    const admitNow = (): Admitted => admit(principal, code, fn, args, context, abandoned, internal, false, only, proof)
    let admitted: Admitted
    try { admitted = admitNow() } catch (error) { admitted = await admittedAfter(error, admitNow, context, abandoned, internal) }
    const { module, found, heldKey, heldLimit, metered } = admitted
    const payment = paymentWalk(() => fallbackToPerRequest?.() === true)
    const marked = internal ? null : registry.confirmFor(code, fn, args)
    // A call whose standard says where the check reads what it publishes is read through the provider the walk would ask first, and goes to that provider alone: a provider that fails after
    // the check is not walked past, since the next would publish what was not read. A call with no such provider is read through nothing, which the check refuses.
    const sourced = marked?.source !== undefined && !registry.isCoreAnswered(code, found.group)
    const pinned = sourced ? admitted.list.find((provider) => payment.passes(provider)) : undefined
    const list = sourced ? pinned === undefined ? [] : [pinned] : admitted.list
    const reads = marked?.source === undefined || pinned === undefined ? undefined : scanSourceOf(marked.source, scanReader(pinned, code, found.moduleCode, marked.source, context))
    const asked = internal ? undefined : confirmedCall(registry, confirmEach?.(), marked, code, fn, found.group, context, (work, controller) => settle(work, context, controller, abandoned), () => { metered?.failed() }, reads)
    if (asked !== undefined) { const refusal = await asked; if (refusal !== undefined) return answeredRefusal(registry, code, fn, refusal, proof) }
    const ticket = tracker?.start({
      caller: context.caller,
      ...(context.onBehalfOf === undefined ? {} : { onBehalfOf: context.onBehalfOf }),
      code,
      waitWords: module.waitWords
    })
    const alone = answersAlone(found.moduleCode, fn)
    const judge = followsNoOffchain?.()
    const given = handedArguments(found.moduleCode, fn, args, judge !== undefined && [context.caller, context.onBehalfOf].some((party) => party !== undefined && judge(party)))
    const lookup = startLookupCount(found.moduleCode, fn, context.background === true, noteLookup?.())
    let words: string | undefined
    let crashed = false
    try {
      for (const provider of list) {
        if (context.deadlineAt <= now()) throw fail('timeout', wordsFor('timeout'))
        if (running(heldKey) >= heldLimit) throw fail('limit', wordsFor('limit'))
        if (!payment.passes(provider) || outcomes?.()?.asked(provider.id) === false) { if (alone) break; continue }
        const asked = lookup.reached(now())
        metered?.begin(provider.meterOverhead)
        // What this provider says of its answer is heard only for a caller that asked, and only until the router stops waiting for it.
        const mark: Mark | undefined = proof === undefined ? undefined : { proven: false, block: undefined, open: true }
        const { handed, controller } = handOut(context, context.deadlineAt, internal, provider, mark, proof)
        const work = new Promise<unknown>((resolve) => {
          resolve(provider.call(found.moduleCode, fn, given, handed))
        })
        const ended = hold(heldKey, work, context.deadlineAt, abandoned)
        watchers.get(context)?.(ended)
        let value: unknown
        try {
          value = await settle(work, context, controller, abandoned)
          if (mark !== undefined) mark.open = false
        } catch (error) {
          if (mark !== undefined) mark.open = false
          if (!isOrivonErrorLike(error)) crashed = true
          words = afterMiss(error, provider, asked, context.deadlineAt, abandoned, false)
          metered?.unspent()
          payment.missed(provider)
          if (alone) break
          continue
        }
        const checked = answered(code, found.moduleCode, fn, args, value)
        if (checked === undefined) {
          noteWrongForm(found.moduleCode, fn)
          throw unreadableAnswer(fail('invalid', wordsFor('invalid')))
        }
        if (mark !== undefined) {
          // With `only`, an answer that is not proven is the answer of a provider that could not answer this call: no strike, and the walk goes on.
          if (proof === 'only' && !mark.proven) {
            metered?.unspent()
            payment.missed(provider)
            if (alone) break
            continue
          }
          outcomes?.()?.answered(provider.id)
          lookup.answered()
          metered?.value(checked.value)
          // The chain's first asker learns which provider this read was answered through, as it learns the proof the provider gave.
          context.readThrough?.(provider.id)
          const proved: ProvedAnswer = { value: checked.value, proven: mark.proven, ...(mark.proven && mark.block !== undefined ? { block: mark.block } : {}) }
          return proved
        }
        outcomes?.()?.answered(provider.id)
        lookup.answered()
        metered?.value(checked.value)
        return checked.value
      }
      if (alone && list.length > 1) noteRefusedCall(found.moduleCode, fn, 'sole-answerer')
      const unanswered = fail('unavailable', words ?? wordsFor('unavailable'))
      throw crashed ? providerCrashed(unanswered) : unanswered
    } catch (error) {
      lookup.ended(words)
      metered?.failed()
      throw error
    } finally {
      ticket?.end()
    }
  }

  /**
   * One stream's walk: the providers in the person's order, each given the idle time for its first item, and the first to send one (or to
   * end with a final value) keeps the stream. The stream is bounded by `USE_LIMITS.maxStreamMs` from now; a call a page made is not given
   * the function's own deadline, which is the wait for an item, and one made inside another call ends with it.
   */
  async function routeStream (principal: Principal, code: string, fn: string, args: readonly unknown[], context: CallContext, asker: AbortSignal, internal: boolean, only?: string, proof?: ProofAsk): Promise<RoutedStream> {
    const tracked = track(principal, asker)
    let handedOver = false
    try {
      const stream = await routeStreamWalk(principal, code, fn, args, context, tracked, internal, only, proof)
      handedOver = true
      return stream
    } finally {
      // A stream that was handed over is in flight until it ends (`routeStreamWalk` releases it then).
      if (!handedOver) tracked.release()
    }
  }

  async function routeStreamWalk (principal: Principal, code: string, fn: string, args: readonly unknown[], context: CallContext, tracked: TrackedCall, internal: boolean, only?: string, proof?: ProofAsk): Promise<RoutedStream> {
    const abandoned = tracked.signal
    const admitNow = (): Admitted => admit(principal, code, fn, args, context, abandoned, internal, true, only, proof)
    let admitted: Admitted
    try { admitted = admitNow() } catch (error) { admitted = await admittedAfter(error, admitNow, context, abandoned, internal) }
    const { module, found, list, heldKey, heldLimit, metered } = admitted
    const started = now()
    const endAt = context.depth === 1 ? started + USE_LIMITS.maxStreamMs : Math.min(context.deadlineAt, started + USE_LIMITS.maxStreamMs)
    const idleMs = Math.min(found.deadlineMs ?? USE_LIMITS.streamIdleMs, USE_LIMITS.streamIdleMs)
    const ticket = tracker?.start({
      caller: context.caller,
      ...(context.onBehalfOf === undefined ? {} : { onBehalfOf: context.onBehalfOf }),
      code,
      waitWords: module.waitWords
    })
    let handedOver = false
    const payment = paymentWalk(() => fallbackToPerRequest?.() === true)
    try {
      for (const provider of list) {
        if (endAt <= now()) throw fail('timeout', wordsFor('timeout'))
        if (running(heldKey) >= heldLimit) throw fail('limit', wordsFor('limit'))
        if (!payment.passes(provider) || outcomes?.()?.asked(provider.id) === false) continue
        const asked = now()
        metered?.begin(provider.meterOverhead)
        const { handed, controller } = handOut(context, endAt, internal, provider)
        const session = openStream({
          open: () => provider.call(found.moduleCode, fn, args, handed),
          checker: streamChecker(found.spec) as NonNullable<ReturnType<typeof streamChecker>>,
          controller,
          abandoned,
          idleMs,
          endAt,
          now,
          refuse: (kind) => fail(kind, wordsFor(kind)),
          kindOf: unreachable,
          abandonedAs: () => abandonedAs(abandoned)
        })
        hold(heldKey, session.finished, endAt, abandoned) // orivon:floating-ok -- the promise only settles when the slot is freed and never rejects
        let head: IteratorResult<unknown, unknown>
        try {
          head = await session.stream.next()
        } catch (error) {
          afterMiss(error, provider, asked, Math.min(endAt, asked + idleMs), abandoned, true)
          metered?.unspent()
          payment.missed(provider)
          continue
        }
        outcomes?.()?.answered(provider.id)
        handedOver = true
        const endTicket = (): void => { ticket?.end(); tracked.release() }
        session.ended.then(endTicket, endTicket)
        const stream = replayFirst(session.stream, head)
        return metered === null ? stream : metered.stream(stream, head)
      }
      throw fail('unavailable', wordsFor('unavailable'))
    } catch (error) {
      metered?.failed()
      throw error
    } finally {
      if (!handedOver) ticket?.end()
    }
  }

  /** The answer the router passes on (an account rewritten to its canonical text, `call-rules.ts`), or undefined when it breaks the shape or a rule of its function. */
  function answered (code: string, moduleCode: string, fn: string, args: readonly unknown[], value: unknown): { readonly value: unknown } | undefined {
    if (!registry.checkResult(code, fn, value).ok || answerRuleBroken(moduleCode, fn, value)) return undefined
    return checkedAnswer(moduleCode, fn, args, value)
  }

  /** `caller` is whoever asks, for a table that answers a caller in the scope of an entry of its own (a site's integration, for that site alone). */
  function hasProviderFor (code: string, internal: boolean, caller: Principal): boolean {
    const module = registry.lookup(code)
    if (module === null) return false
    return registry.groupsFor(code).some((group) => {
      if (!internal && registry.isBrowserOnly(code, group)) return false
      const table = tableFor(code, module.code, group, internal ? undefined : caller)
      return table.some((provider) => provider.codes.includes(module.code) && answersGroup(provider, module.code, group))
    })
  }

  const forBroker: StreamingUseRouter = {
    // Whatever the principal says, this door counts what a page may use: internal power is only `callInternal`.
    hasProvider: (code, caller) => hasProviderFor(code, false, caller),
    // A principal that merely looks internal gets no more here than a page: internal power is only `callInternal`.
    call: (call: UseCall, abandoned: AbortSignal) => route(call.caller, call.code, call.fn, call.args, call, abandoned, false, undefined, call.proof),
    stream: (call: UseCall, abandoned: AbortSignal) => routeStream(call.caller, call.code, call.fn, call.args, call, abandoned, false, undefined, call.proof)
  }

  /**
   * The context of a call the browser's own code makes: a fresh chain, or one level inside the call `options.parent` is, with what is left of its time. A function that
   * declares no deadline is ended by the signal of the call; a call that carries none is given the longest a call may take, so a caller that forgot it is bounded.
   */
  function internalContext (principal: Principal, found: Declared, options: InternalCallOptions): CallContext {
    const started = now()
    const unended = !found.streams && found.deadlineMs === undefined && options.signal === undefined
    if (options.parent === undefined) {
      const root = topLevel(principal, started, unended ? USE_LIMITS.maxCallMs : found.streams || found.deadlineMs === undefined || options.deadlineMs === undefined ? found.deadlineMs : Math.max(found.deadlineMs, options.deadlineMs), options.onBehalfOf, options.sender, options.sender === undefined ? options.background : undefined, options.lane, options.tunnel)
      const context: CallContext = { ...root, ...(options.progress === undefined ? {} : { lines: options.progress }), ...(options.row === undefined ? {} : { row: options.row }), ...(options.readThrough === undefined ? {} : { readThrough: options.readThrough }), ...(options.hostAsked === undefined ? {} : { hostAsked: options.hostAsked }) }
      if (options.onWork !== undefined) watchers.set(context, options.onWork)
      return context
    }
    const parent = parents.get(options.parent as ProviderContext) ?? ('caller' in options.parent ? options.parent : undefined)
    if (parent === undefined) throw fail('invalid', wordsFor('invalid'))
    const next = nested(parent, principal, started)
    if (!next.ok) throw fail(next.code, wordsFor(next.code))
    const own = found.streams ? USE_LIMITS.maxStreamMs : found.deadlineMs === undefined ? unended ? USE_LIMITS.maxCallMs : NO_DEADLINE : Math.min(found.deadlineMs, USE_LIMITS.maxCallMs)
    const context = { ...next.context, deadlineAt: Math.min(next.context.deadlineAt, started + own) }
    if (options.onWork !== undefined) watchers.set(context, options.onWork)
    return context
  }

  /** `declared` for a call by the browser's own code: the principal must be on the internal list and the function must exist. */
  function declaredInternal (principal: Principal, code: string, fn: string): Declared {
    if (!isInternalPrincipal(principal)) throw fail('denied', wordsFor('denied'))
    const found = declared(code, fn)
    if (found === null) throw fail(registry.lookup(code) === null ? 'unavailable' : 'invalid', 'no such function')
    return found
  }

  return {
    ...forBroker,
    forBroker,
    partiesOf (context) {
      const served = parents.get(context)
      return served === undefined || (served.tunnel !== undefined && !isTunnelKind(served.tunnel))
        ? undefined
        : {
            caller: served.caller,
            ...(served.root === undefined ? {} : { root: served.root }),
            ...(served.onBehalfOf === undefined ? {} : { onBehalfOf: served.onBehalfOf }),
            ...(served.page === undefined ? {} : { page: served.page }),
            ...(served.sender === undefined ? {} : { sender: served.sender }),
            ...(served.background === undefined ? {} : { background: served.background }),
            ...(served.tunnel === undefined ? {} : { tunnel: served.tunnel }), ...(served.names === undefined ? {} : { names: served.names }),
            ...(internals.has(context) ? { internal: true as const } : {}),
            ...(sinks.has(context) ? { progress: sinks.get(context) as LineSink } : {}),
            ...(served.lines === undefined ? {} : { lines: served.lines }),
            ...(served.readThrough === undefined ? {} : { readThrough: served.readThrough })
          }
    },
    hasProvider: (code, caller) => hasProviderFor(code, isInternalPrincipal(caller), caller),
    cancelCallsOf: (principal) => cancel(principal),
    async callInternal (principal, code, fn, args, options) {
      const context = internalContext(principal, declaredInternal(principal, code, fn), options)
      return await route(principal, code, fn, args, context, options.signal ?? new AbortController().signal, true, options.provider, options.proof)
    },
    async streamInternal (principal, code, fn, args, options) {
      const context = internalContext(principal, declaredInternal(principal, code, fn), options)
      return await routeStream(principal, code, fn, args, context, options.signal ?? new AbortController().signal, true, options.provider)
    }
  }
}
