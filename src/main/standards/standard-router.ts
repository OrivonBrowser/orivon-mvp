// Routes one call of a standard code to the provider that answers it: the person's order for the code, the
// providers of a keyed call's namespace, the core's own providers for a code the core answers. A page's call and
// the browser's own call take different doors: only `callInternal` reaches a browser-only function, and the
// router the broker holds has no way to make one. The router never tells a caller which provider answered.

import { domainToASCII } from 'node:url'
import { fail } from '../../broker/errors.js'
import { isInternalPrincipal, parsePrincipal, type Principal } from '../../broker/policy/principal.js'
import { USE_LIMITS, type OrivonErrorCode } from '../../contracts/index.js'
import { MAX_CALL_DEPTH, nested, topLevel, type CallContext, type CallingPage } from '../../standards/call-context.js'
import type { ProviderOutcomes } from '../../integrations/strikes.js'
import { streamChecker } from '../../standards/call-shape.js'
import { isStreamResult, type FunctionSpec, type StandardModule } from '../../standards/module-format.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { RoutedStream, UseBudgets, UseCall, UseRouter } from '../../broker/use-contracts.js'
import type { CallTracker } from './call-tracker.js'
import { BUCKET_CAPACITY, REFILL_PER_SECOND, createRateBuckets } from './rate-buckets.js'
import { createInFlight } from './in-flight.js'
import { openStream, replayFirst } from './stream-session.js'
import { startMetering, type MeteredCall } from './use-metering.js'
import { paymentWalk } from './who-pays.js'
import type { Billing } from './who-pays.js'

export { BUCKET_CAPACITY, REFILL_PER_SECOND }

/**
 * What a provider is handed with a call: how deep the chain is, when it must be over and a signal that fires when
 * the answer is no longer wanted. It names neither the site nor whom the chain serves, nor the code as the page asked
 * for it: a provider learns what its own call carries and nothing of what the person browses. A provider that makes a
 * call of its own passes this as `parent`, and the router finds the rest.
 */
export interface ProviderContext {
  readonly depth: number
  readonly deadlineAt: number
  readonly signal: AbortSignal
}

/**
 * What the promise a provider returns resolves to for a function that streams its result, as an async generator's result does: each value it
 * yields is an item and the value it returns is the final value. A plain value for such a function is an answer of the wrong shape, and so is an
 * iterable for any other.
 */
export type ProviderStream = AsyncIterable<unknown, unknown, undefined>

/**
 * Something that answers calls of the codes it lists. It carries no connection level: how well connected an
 * answer is comes from the connection levels the browser holds about the provider, never from the provider.
 */
export interface CodeProvider {
  readonly id: string
  /** The name the person sees. */
  readonly name: string
  /** Where it runs, in the person's words ("this computer"). */
  readonly where: string
  /** The module codes it answers, as the modules define them (never a profile). */
  readonly codes: readonly string[]
  /** For a keyed code, the namespaces or record types it serves; absent, every key. */
  readonly keys?: readonly string[]
  /** For a module code, the groups of its functions it answers (a node declared for a profile); a code not named here is answered in every group. */
  readonly groups?: Readonly<Record<string, readonly string[]>>
  /** How the person pays for its answers; absent, nothing the router needs to weigh. */
  readonly billing?: Billing
  call (code: string, fn: string, args: readonly unknown[], context: ProviderContext): Promise<unknown>
}

/** Who may answer a code. The table holds the person's order; the core's own providers are listed apart, so an integration cannot claim to be one. */
export interface ProviderTable {
  /** The providers of a module code in the person's order. `caller` is whoever the call is made as; a table may answer an integration's own choice for it. */
  providersFor (code: string, caller?: Principal): readonly CodeProvider[]
  /** The providers the browser itself registered for the module code, which answer its coreAnswered codes and groups. */
  coreFor (code: string): readonly CodeProvider[]
}

export interface InternalCallOptions {
  /** Whom the chain serves ("the load of bisq.eth"). When a `parent` is given, the parent's party wins and this is ignored. */
  readonly onBehalfOf?: string
  /** The web contents of the tab the work serves, when a tab caused it: a provider that asks the person asks on that tab. Ignored when a `parent` is given. */
  readonly sender?: number
  /** Work no tab caused: a provider that asks the person asks over the wallet's own page. Used with `sender` absent; ignored when a `parent` is given. */
  readonly background?: true
  /** Ask exactly this provider, with no fallback. */
  readonly provider?: string
  /**
   * The call this one is made inside: the context a provider was handed, or a call context. One level deeper, with
   * what is left of its deadline and never more than the function's own. A provider context the router did not hand
   * out is refused `'invalid'`.
   */
  readonly parent?: CallContext | ProviderContext
  /** Fires when the answer is no longer wanted. */
  readonly signal?: AbortSignal
}

/** Whom a call serves, as the browser's own providers need it: the principal whose space the work happens in, and the party of the chain. */
export interface ServedParties {
  readonly caller: Principal
  readonly onBehalfOf?: string
  /** The page whose call starts the chain, when a page made it. */
  readonly page?: CallingPage
  /** The web contents of the page the chain serves, when a page started it. */
  readonly sender?: number
  /** Set when main made the call for work no tab caused (`InternalCallOptions.background`). */
  readonly background?: true
  /** Set when the call came through `callInternal`, which only main-process code can make: a caller's name alone never says so. */
  readonly internal?: true
}

/** A `UseRouter` that carries streams, as this module's router always does. */
export interface StreamingUseRouter extends UseRouter {
  stream (call: UseCall, abandoned: AbortSignal): Promise<RoutedStream>
}

export interface StandardRouter extends StreamingUseRouter {
  /**
   * Whom a context this router handed out serves; undefined for any other. Only the browser's own providers are built with
   * it, because a provider that learns the caller learns what the person browses: a provider the browser does not ship
   * receives the context alone.
   */
  partiesOf (context: ProviderContext): ServedParties | undefined
  /** A call by main-process code on the internal list; never reachable through `forBroker`. */
  callInternal (principal: Principal, code: string, fn: string, args: readonly unknown[], options: InternalCallOptions): Promise<unknown>
  /** `callInternal` for a function that streams its result, as `UseRouter.stream` is for a page; `options.signal` is the asker's. */
  streamInternal (principal: Principal, code: string, fn: string, args: readonly unknown[], options: InternalCallOptions): Promise<RoutedStream>
  /** The page-facing door, which holds nothing but `hasProvider`, `call` and `stream`. */
  readonly forBroker: StreamingUseRouter
}

export interface StandardRouterOptions {
  readonly registry: StandardRegistryView
  readonly providers: ProviderTable
  readonly now: () => number
  readonly tracker?: CallTracker | undefined
  /** Who hears which provider answered and which missed its deadline. Read at each call, because what keeps the record starts after the router. */
  readonly outcomes?: (() => ProviderOutcomes | undefined) | undefined
  /** The daily budgets of metered groups, read at each call because the broker that holds them starts after the router. */
  readonly budgets?: (() => UseBudgets | undefined) | undefined
  /** Whether a call may go on to a provider paid for request by request after one paid for by a plan could not answer; absent, it may not. */
  readonly fallbackToPerRequest?: (() => boolean) | undefined
}

/** A deadline shorter than this says nothing against the provider that missed it: a nested call near the end of its chain has little time left. */
export const MIN_BUDGET_TO_STRIKE_MS = 1_000
/** A timer may fire this much before the clock reads its moment; an answer that came earlier than the deadline by more is not a miss. */
const CLOCK_SLACK_MS = 5

const UNREADABLE = Symbol('unreadable answer')

/**
 * Marks the `invalid` the router raises when a provider answered but its answer is not the shape the call declares. It is no refusal by the network: whatever the
 * call asked for may have been done, which a caller that sends something needs to tell from a provider that refused the request itself.
 */
export function unreadableAnswer<T extends Error> (error: T): T {
  Object.defineProperty(error, UNREADABLE, { value: true })
  return error
}

/** Whether `error` is the router's answer-shape failure (`unreadableAnswer`), as opposed to an `invalid` a provider raised. */
export const isUnreadableAnswer = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[UNREADABLE] === true

/** Whether `provider` answers the functions of `group` of the module `moduleCode`. */
export function answersGroup (provider: CodeProvider, moduleCode: string, group: string): boolean {
  const groups = provider.groups !== undefined && Object.hasOwn(provider.groups, moduleCode) ? provider.groups[moduleCode] : undefined
  return groups === undefined || groups.includes(group)
}

const FORWARDED: ReadonlySet<string> = new Set<OrivonErrorCode>(['unavailable', 'timeout', 'denied', 'limit', 'invalid', 'closed'])

/** One wording per code, so that what a page reads never names the provider that failed. */
const WORDS: Readonly<Record<string, string>> = {
  unavailable: 'no provider can answer this call now',
  timeout: 'the call took too long',
  denied: 'this call is not allowed',
  limit: 'too many calls',
  invalid: 'the answer does not have the declared shape',
  closed: 'the call is no longer wanted'
}

/** Functions whose answer must set exactly one of these fields: the shape language cannot say it. */
const EXACTLY_ONE: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  ETH_NET_0_1: { call: ['data', 'revert', 'offchainLookup'] },
  GNOSIS_NET_0_1: { call: ['data', 'revert'] }
}

const wordsFor = (code: OrivonErrorCode): string => WORDS[code] ?? WORDS.unavailable as string

interface Declared {
  readonly moduleCode: string
  readonly group: string
  readonly keyed: boolean
  readonly deadlineMs: number
  readonly spec: FunctionSpec
  /** The function streams its result. */
  readonly streams: boolean
}

interface Admitted {
  readonly module: StandardModule
  readonly found: Declared
  readonly list: readonly CodeProvider[]
  readonly heldKey: string
  /** Set for a call of a metered function by a holder of a grant: what it used is counted against that grant's budget. */
  readonly metered: MeteredCall | null
}

/** The last label of a name in lower case with a dot before it, or null when the name has none (empty, only dots) or the label cannot be one. */
function namespaceOf (name: string): string | null {
  const bare = name.endsWith('.') ? name.slice(0, -1) : name
  const label = domainToASCII(bare.slice(bare.lastIndexOf('.') + 1).toLowerCase())
  return /^[a-z0-9-]+$/.test(label) ? `.${label}` : null
}

export function createStandardRouter ({ registry, providers, now, tracker, outcomes, budgets, fallbackToPerRequest }: StandardRouterOptions): StandardRouter {
  const { take } = createRateBuckets(now)
  /** The full context of each one handed to a provider, so a nested call finds the caller and the party the provider never saw. */
  const parents = new WeakMap<ProviderContext, CallContext>()
  /** The contexts handed out for a call that came through `callInternal`. */
  const internals = new WeakSet<ProviderContext>()
  /** Provider calls whose work has not ended, per principal and code. */
  const { hold, count: running } = createInFlight(now)

  function declared (code: string, fn: string): Declared | null {
    const module = registry.lookup(code)
    if (module === null || !Object.hasOwn(module.functions, fn) || !registry.functionsFor(code).includes(fn)) return null
    const spec = module.functions[fn]
    return spec === undefined ? null : { moduleCode: module.code, group: spec.group, keyed: module.keyedBy !== undefined && spec.args.some((arg) => arg.name === module.keyedBy?.arg), deadlineMs: spec.deadlineMs, spec, streams: isStreamResult(spec.result) }
  }

  /** The providers that may answer this call, in the order to ask them. */
  function candidates (caller: Principal, code: string, fn: string, args: readonly unknown[], moduleCode: string, group: string, keyed: boolean, only: string | undefined): readonly CodeProvider[] {
    const table = registry.isCoreAnswered(code, group) ? providers.coreFor(moduleCode) : providers.providersFor(moduleCode, caller)
    let key: string | null = null
    if (keyed) {
      const routing = registry.keyOf(code, fn, args)
      if (routing === null) throw fail('invalid', wordsFor('invalid'))
      key = routing.kind === 'namespace' ? namespaceOf(routing.value) : routing.value.toLowerCase()
      if (key === null) throw fail('invalid', wordsFor('invalid'))
    }
    return table.filter((provider) =>
      provider.codes.includes(moduleCode) &&
      answersGroup(provider, moduleCode, group) &&
      (only === undefined || provider.id === only) &&
      (key === null || provider.keys === undefined || provider.keys.some((served) => served.toLowerCase() === key))
    )
  }

  /** Waits for `work`, the deadline or the end of interest, whichever comes first. */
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
      const timer = setTimeout(() => { stop('timeout') }, Math.max(0, context.deadlineAt - now()))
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
  function admit (principal: Principal, code: string, fn: string, args: readonly unknown[], context: CallContext, abandoned: AbortSignal, internal: boolean, streaming: boolean, only: string | undefined): Admitted {
    if (context.depth > MAX_CALL_DEPTH) throw fail('limit', wordsFor('limit'))
    if (context.deadlineAt <= now()) throw fail('timeout', wordsFor('timeout'))
    if (abandoned.aborted) throw streaming ? abandonedAs(abandoned) : fail('closed', wordsFor('closed'))
    const module = registry.lookup(code)
    if (module === null) throw fail('unavailable', wordsFor('unavailable'))
    const found = declared(code, fn)
    if (found === null) throw fail('invalid', `${fn} is not a function of this code`)
    if (found.streams !== streaming) throw fail('invalid', `${fn} ${streaming ? 'does not stream its result' : 'streams its result: ask for it as a stream'}`)
    const shape = registry.checkCall(code, fn, args)
    if (!shape.ok) throw fail('invalid', `${fn}: ${shape.reason}`)
    if (!internal && registry.isBrowserOnly(code, found.group)) throw fail('denied', wordsFor('denied'))
    // A page is metered by who it is; the browser's own call by the request it serves, so one page cannot drive unmetered work
    // to the person's node and the browser's other work does not share its bucket. A call that serves no request is not metered.
    // An integration's call that serves a request is metered by the chain's root as well, or one site looping lookups through a
    // resolver would empty the bucket every other site's nested reads through that resolver need.
    const rooted = !internal && context.onBehalfOf !== undefined && parsePrincipal(principal)?.kind === 'integration' ? `${context.onBehalfOf}\n` : ''
    const meter = internal ? (context.onBehalfOf === undefined ? null : `internal\n${principal}\n${context.onBehalfOf}\n${found.moduleCode}`) : `page\n${principal}\n${rooted}${found.moduleCode}`
    if (meter !== null && !take(meter, found.moduleCode, internal)) throw fail('limit', wordsFor('limit'))
    // Before any provider is asked, and before the lack of one is known: a page whose budget is spent is told so whoever could have answered.
    const counting = internal ? null : registry.meterFor(code, fn)
    const metered = counting === null ? null : startMetering({ source: budgets?.(), meter: counting, principal, code, group: found.group, spec: found.spec, args, unavailable: () => fail('unavailable', wordsFor('unavailable')) })
    const list = candidates(principal, code, fn, args, found.moduleCode, found.group, found.keyed, only)
    if (list.length === 0) throw fail('unavailable', wordsFor('unavailable'))
    // A cancel and a timeout end the wait, not necessarily the provider's work, so the work is counted until it ends: the limit on
    // calls in flight then bounds the work that can be started, not only the calls being waited for. The browser's own calls are
    // counted by principal and code, whatever request each serves, because a page can drive an internal caller (a payment or a
    // signing sheet) and the requests are as many as the page makes them.
    const heldKey = internal ? `internal\n${principal}\n${only ?? ''}\n${found.moduleCode}` : `page\n${principal}\n${rooted}${found.moduleCode}`
    return { module, found, list, heldKey, metered }
  }

  /**
   * What a provider that failed or ran out of time before it answered means for the walk: the miss is recorded when it came at the deadline,
   * and the walk goes on only for `unavailable`. Returns to go on, throws to end the call.
   */
  function afterMiss (error: unknown, provider: CodeProvider, asked: number, deadlineAt: number, abandoned: AbortSignal, streaming: boolean): void {
    if (abandoned.aborted) throw streaming ? abandonedAs(abandoned) : fail('closed', wordsFor('closed'))
    const kind = unreachable(error)
    // An adapter that gave up at the deadline answers `unavailable` as often as the router's own timer wins the race to `timeout`: both are a miss.
    // A refusal that came well before the deadline is not: a node that refuses a bad request is answering well, whatever code the refusal wears.
    const late = (kind === 'timeout' || kind === 'unavailable') && now() + CLOCK_SLACK_MS >= deadlineAt
    if (late && deadlineAt - asked >= MIN_BUDGET_TO_STRIKE_MS) outcomes?.()?.missed(provider.id, asked)
    if (late && kind === 'unavailable') throw fail('timeout', wordsFor('timeout'))
    if (kind !== 'unavailable') throw fail(kind, wordsFor(kind))
  }

  /** The context a provider is handed, which the router can trace back to the call it serves. */
  function handOut (context: CallContext, deadlineAt: number, internal: boolean): { handed: ProviderContext, controller: AbortController } {
    const controller = new AbortController()
    const handed: ProviderContext = { depth: context.depth, deadlineAt, signal: controller.signal }
    parents.set(handed, context)
    if (internal) internals.add(handed)
    return { handed, controller }
  }

  async function route (principal: Principal, code: string, fn: string, args: readonly unknown[], context: CallContext, abandoned: AbortSignal, internal: boolean, only?: string): Promise<unknown> {
    const { module, found, list, heldKey, metered } = admit(principal, code, fn, args, context, abandoned, internal, false, only)
    const ticket = tracker?.start({
      caller: context.caller,
      ...(context.onBehalfOf === undefined ? {} : { onBehalfOf: context.onBehalfOf }),
      code,
      waitWords: module.waitWords
    })
    const payment = paymentWalk(() => fallbackToPerRequest?.() === true)
    try {
      for (const provider of list) {
        if (context.deadlineAt <= now()) throw fail('timeout', wordsFor('timeout'))
        if (running(heldKey) >= USE_LIMITS.inFlightPerCode) throw fail('limit', wordsFor('limit'))
        if (!payment.passes(provider) || outcomes?.()?.asked(provider.id) === false) continue
        const asked = now()
        metered?.begin()
        const { handed, controller } = handOut(context, context.deadlineAt, internal)
        const work = new Promise<unknown>((resolve) => {
          resolve(provider.call(found.moduleCode, fn, args, handed))
        })
        hold(heldKey, work, context.deadlineAt)
        let value: unknown
        try {
          value = await settle(work, context, controller, abandoned)
        } catch (error) {
          afterMiss(error, provider, asked, context.deadlineAt, abandoned, false)
          metered?.unspent()
          payment.missed(provider)
          continue
        }
        if (!answered(code, found.moduleCode, fn, value)) throw unreadableAnswer(fail('invalid', wordsFor('invalid')))
        outcomes?.()?.answered(provider.id)
        metered?.value(value)
        return value
      }
      throw fail('unavailable', wordsFor('unavailable'))
    } catch (error) {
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
  async function routeStream (principal: Principal, code: string, fn: string, args: readonly unknown[], context: CallContext, abandoned: AbortSignal, internal: boolean, only?: string): Promise<RoutedStream> {
    const { module, found, list, heldKey, metered } = admit(principal, code, fn, args, context, abandoned, internal, true, only)
    const started = now()
    const endAt = context.depth === 1 ? started + USE_LIMITS.maxStreamMs : Math.min(context.deadlineAt, started + USE_LIMITS.maxStreamMs)
    const idleMs = Math.min(found.deadlineMs, USE_LIMITS.streamIdleMs)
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
        if (running(heldKey) >= USE_LIMITS.inFlightPerCode) throw fail('limit', wordsFor('limit'))
        if (!payment.passes(provider) || outcomes?.()?.asked(provider.id) === false) continue
        const asked = now()
        metered?.begin()
        const { handed, controller } = handOut(context, endAt, internal)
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
        hold(heldKey, session.finished, endAt)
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
        const endTicket = (): void => { ticket?.end() }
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

  /** The error an asker that left ends a stream with: `closed`, or `denied` when it left because the grant was taken back. */
  function abandonedAs (abandoned: AbortSignal): Error {
    const kind = (abandoned.reason as { code?: unknown } | undefined)?.code === 'denied' ? 'denied' : 'closed'
    return fail(kind, wordsFor(kind))
  }

  function answered (code: string, moduleCode: string, fn: string, value: unknown): boolean {
    if (!registry.checkResult(code, fn, value).ok) return false
    const fields = EXACTLY_ONE[moduleCode]?.[fn]
    if (fields === undefined) return true
    const record = value as Record<string, unknown>
    return fields.filter((field) => record[field] !== null && record[field] !== undefined).length === 1
  }

  /** `caller` is whoever asks, for a table that answers a caller in the scope of an entry of its own (a site's integration, for that site alone). */
  function hasProviderFor (code: string, internal: boolean, caller: Principal): boolean {
    const module = registry.lookup(code)
    if (module === null) return false
    return registry.groupsFor(code).some((group) => {
      if (!internal && registry.isBrowserOnly(code, group)) return false
      const table = registry.isCoreAnswered(code, group) ? providers.coreFor(module.code) : providers.providersFor(module.code, internal ? undefined : caller)
      return table.some((provider) => provider.codes.includes(module.code) && answersGroup(provider, module.code, group))
    })
  }

  const forBroker: StreamingUseRouter = {
    // Whatever the principal says, this door counts what a page may use: internal power is only `callInternal`.
    hasProvider: (code, caller) => hasProviderFor(code, false, caller),
    // A principal that merely looks internal gets no more here than a page: internal power is only `callInternal`.
    call: (call: UseCall, abandoned: AbortSignal) => route(call.caller, call.code, call.fn, call.args, call, abandoned, false),
    stream: (call: UseCall, abandoned: AbortSignal) => routeStream(call.caller, call.code, call.fn, call.args, call, abandoned, false)
  }

  /** The context of a call the browser's own code makes: a fresh chain, or one level inside the call `options.parent` is, with what is left of its time. */
  function internalContext (principal: Principal, found: Declared, options: InternalCallOptions): CallContext {
    const started = now()
    if (options.parent === undefined) return topLevel(principal, started, found.deadlineMs, options.onBehalfOf, options.sender, options.sender === undefined ? options.background : undefined)
    const parent = parents.get(options.parent as ProviderContext) ?? ('caller' in options.parent ? options.parent : undefined)
    if (parent === undefined) throw fail('invalid', wordsFor('invalid'))
    const next = nested(parent, principal, started)
    if (!next.ok) throw fail(next.code, wordsFor(next.code))
    const own = found.streams ? USE_LIMITS.maxStreamMs : Math.min(found.deadlineMs, USE_LIMITS.maxCallMs)
    return { ...next.context, deadlineAt: Math.min(next.context.deadlineAt, started + own) }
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
      return served === undefined
        ? undefined
        : {
            caller: served.caller,
            ...(served.onBehalfOf === undefined ? {} : { onBehalfOf: served.onBehalfOf }),
            ...(served.page === undefined ? {} : { page: served.page }),
            ...(served.sender === undefined ? {} : { sender: served.sender }),
            ...(served.background === undefined ? {} : { background: served.background }),
            ...(internals.has(context) ? { internal: true as const } : {})
          }
    },
    hasProvider: (code, caller) => hasProviderFor(code, isInternalPrincipal(caller), caller),
    async callInternal (principal, code, fn, args, options) {
      const context = internalContext(principal, declaredInternal(principal, code, fn), options)
      return await route(principal, code, fn, args, context, options.signal ?? new AbortController().signal, true, options.provider)
    },
    async streamInternal (principal, code, fn, args, options) {
      const context = internalContext(principal, declaredInternal(principal, code, fn), options)
      return await routeStream(principal, code, fn, args, context, options.signal ?? new AbortController().signal, true, options.provider)
    }
  }
}
