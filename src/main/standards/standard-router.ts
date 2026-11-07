// Routes one call of a standard code to the provider that answers it: the person's order for the code, the
// providers of a keyed call's namespace, the core's own providers for a code the core answers. A page's call and
// the browser's own call take different doors: only `callInternal` reaches a browser-only function, and the
// router the broker holds has no way to make one. The router never tells a caller which provider answered.

import { domainToASCII } from 'node:url'
import { fail, isOrivonErrorLike } from '../../broker/errors.js'
import { ETHFS_PRINCIPAL, isInternalPrincipal, parsePrincipal, type Principal } from '../../broker/policy/principal.js'
import { USE_LIMITS, type OrivonErrorCode } from '../../contracts/index.js'
import { MAX_CALL_DEPTH, nested, topLevel, type CallContext, type CallingPage } from '../../standards/call-context.js'
import type { LineSink } from '../../integrations/progress-line.js'
import type { ProviderOutcomes } from '../../integrations/strikes.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { UseCall, UseRouter } from '../../broker/use-contracts.js'
import type { CallTracker } from './call-tracker.js'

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
  /**
   * Where the lines the provider says of what it is doing go, when this call serves a page load someone watches. Only the first call of a chain has one: a
   * call made inside it (a `parent` is given) serves the same load but is not the step the person reads, and its lines are not that step's.
   */
  readonly progress?: LineSink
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
  /** Where the lines of the provider answering this call go; see `InternalCallOptions.progress`. */
  readonly progress?: LineSink
}

export interface StandardRouter extends UseRouter {
  /**
   * Whom a context this router handed out serves; undefined for any other. Only the browser's own providers are built with
   * it, because a provider that learns the caller learns what the person browses: a provider the browser does not ship
   * receives the context alone.
   */
  partiesOf (context: ProviderContext): ServedParties | undefined
  /** A call by main-process code on the internal list; never reachable through `forBroker`. */
  callInternal (principal: Principal, code: string, fn: string, args: readonly unknown[], options: InternalCallOptions): Promise<unknown>
  /** The page-facing door, which holds nothing but `hasProvider` and `call`. */
  readonly forBroker: UseRouter
}

export interface StandardRouterOptions {
  readonly registry: StandardRegistryView
  readonly providers: ProviderTable
  readonly now: () => number
  readonly tracker?: CallTracker | undefined
  /** Who hears which provider answered and which missed its deadline. Read at each call, because what keeps the record starts after the router. */
  readonly outcomes?: (() => ProviderOutcomes | undefined) | undefined
}

/** A principal's bucket on one code holds this many calls, and gains `REFILL_PER_SECOND` a second. */
export const BUCKET_CAPACITY = 64
export const REFILL_PER_SECOND = 8
/** A deadline shorter than this says nothing against the provider that missed it: a nested call near the end of its chain has little time left. */
export const MIN_BUDGET_TO_STRIKE_MS = 1_000
/** A timer may fire this much before the clock reads its moment; an answer that came earlier than the deadline by more is not a miss. */
const CLOCK_SLACK_MS = 5

/** Codes whose bucket holds more: a page that lists sites asks the Web3 Score about some sixty of them on one load. */
const BURST_BY_CODE: Readonly<Record<string, number>> = { WEB3_SCORE_0_1: 128 }
/**
 * Codes whose bucket holds more for the browser's own calls, which a page never makes: the browser reads a site from a source that runs as a page one
 * 1 MiB chunk at a time, so one load of a few hundred files or of a file of a few hundred MiB must not stop midway; reading one EthFS file or planning a
 * folder of them asks the Ethereum node for each of its hundred data contracts; and a payment reads the coins at each address it may spend from (see `BTC_NET_0_1`
 * below). A page that asks for the same code keeps the default.
 */
const INTERNAL_BURST_BY_CODE: Readonly<Record<string, number>> = {
  DATA_GATHERING_0_1: 1024,
  // A payment reads the coins at each address it may spend from (the paying address, its change address and at most 100 the wallet took for refunds, 102) on the paying
  // site's bucket: once for the sheet, once more when Pay plans the routes again because the quote ran short, and once for the executor, 3 x 102 reads and some to spare.
  // The calls in flight are limited apart, to `USE_LIMITS.inFlightPerCode` for each internal principal and code, whichever site they serve.
  // The code of the module, which its `BTC_NET_0_1_READONLY` profile shares.
  BTC_NET_0_1: 384
}
/** A larger burst for one internal caller's code: EthFS reads a whole folder's chunks to plan a write. */
const INTERNAL_BURST_BY_CALLER: Readonly<Record<string, Readonly<Record<string, number>>>> = { [ETHFS_PRINCIPAL]: { ETH_NET_0_1: 512 } }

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

const CRASHED = Symbol('provider crash')

/** Marks the `unavailable` the router ends a walk with after a provider threw something that is no error of ours: that provider may have done what it was asked. */
export function providerCrashed<T extends Error> (error: T): T {
  Object.defineProperty(error, CRASHED, { value: true })
  return error
}

/** Whether `error` is the end of a walk after a provider crashed (`providerCrashed`), as opposed to an `unavailable` a provider chose to raise, which says nothing was done. */
export const isProviderCrash = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[CRASHED] === true

const ADDRESS_HELD = Symbol('address held')

/**
 * Marks the `limit` the wallet raises when a transaction it was asked to sign waited for its address to be free of earlier transactions, and ran out of patience. The router passes
 * the mark on to the caller, because `limit` is also the router's own answer to a meter, a cap on calls in flight and a depth, and a caller that words what went wrong needs to tell them apart.
 */
export function addressHeld<T extends Error> (error: T): T {
  Object.defineProperty(error, ADDRESS_HELD, { value: true })
  return error
}

/** Whether `error` is the end of a wait for an address held by earlier transactions (`addressHeld`), as opposed to any other `limit`. */
export const isAddressHeld = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[ADDRESS_HELD] === true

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
  ETH_NET_0_1: { call: ['data', 'revert', 'offchainLookup'] }
}

const wordsFor = (code: OrivonErrorCode): string => WORDS[code] ?? WORDS.unavailable as string

interface Bucket { tokens: number, at: number, capacity: number }

/** The last label of a name in lower case with a dot before it, or null when the name has none (empty, only dots) or the label cannot be one. */
function namespaceOf (name: string): string | null {
  const bare = name.endsWith('.') ? name.slice(0, -1) : name
  const label = domainToASCII(bare.slice(bare.lastIndexOf('.') + 1).toLowerCase())
  return /^[a-z0-9-]+$/.test(label) ? `.${label}` : null
}

export function createStandardRouter ({ registry, providers, now, tracker, outcomes }: StandardRouterOptions): StandardRouter {
  const buckets = new Map<string, Bucket>()
  /** The full context of each one handed to a provider, so a nested call finds the caller and the party the provider never saw. */
  const parents = new WeakMap<ProviderContext, CallContext>()
  /** The contexts handed out for a call that came through `callInternal`. */
  const internals = new WeakSet<ProviderContext>()
  /** Where the lines of the provider answering a chain's first call go, by the chain's context; a nested context has none. */
  const lines = new WeakMap<CallContext, LineSink>()
  /** Provider calls whose work has not ended, per principal and code: a caller that stops waiting does not always stop the work. */
  const running = new Map<string, number>()

  function take (key: string, moduleCode: string, internal: boolean, principal: string): boolean {
    const time = now()
    const capacity = (internal ? INTERNAL_BURST_BY_CALLER[principal]?.[moduleCode] ?? INTERNAL_BURST_BY_CODE[moduleCode] : undefined) ?? BURST_BY_CODE[moduleCode] ?? BUCKET_CAPACITY
    const bucket = buckets.get(key) ?? { tokens: capacity, at: time, capacity }
    bucket.tokens = Math.min(bucket.capacity, bucket.tokens + Math.max(0, time - bucket.at) * REFILL_PER_SECOND / 1000)
    bucket.at = time
    if (bucket.tokens < 1) {
      buckets.set(key, bucket)
      return false
    }
    bucket.tokens -= 1
    buckets.set(key, bucket)
    if (buckets.size > 1024) sweep(time)
    return true
  }

  /** Counts `work` against `key` until it ends, whoever has stopped waiting for it; a provider that never ends frees the slot one `maxCallMs` after the deadline. */
  function hold (key: string, work: Promise<unknown>, deadlineAt: number): void {
    running.set(key, (running.get(key) ?? 0) + 1)
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      clearTimeout(backstop)
      const left = (running.get(key) ?? 1) - 1
      if (left <= 0) running.delete(key)
      else running.set(key, left)
    }
    const backstop = setTimeout(release, Math.max(0, deadlineAt + USE_LIMITS.maxCallMs - now()))
    backstop.unref?.()
    void work.then(release, release)
  }

  /** A bucket that has refilled completely is the same as no bucket. */
  function sweep (time: number): void {
    for (const [key, bucket] of buckets) {
      if (bucket.tokens + Math.max(0, time - bucket.at) * REFILL_PER_SECOND / 1000 >= bucket.capacity) buckets.delete(key)
    }
  }

  function declared (code: string, fn: string): { moduleCode: string, group: string, keyed: boolean, deadlineMs: number } | null {
    const module = registry.lookup(code)
    if (module === null || !Object.hasOwn(module.functions, fn) || !registry.functionsFor(code).includes(fn)) return null
    const spec = module.functions[fn]
    return spec === undefined ? null : { moduleCode: module.code, group: spec.group, keyed: module.keyedBy !== undefined && spec.args.some((arg) => arg.name === module.keyedBy?.arg), deadlineMs: spec.deadlineMs }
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

  async function route (principal: Principal, code: string, fn: string, args: readonly unknown[], context: CallContext, abandoned: AbortSignal, internal: boolean, only?: string): Promise<unknown> {
    if (context.depth > MAX_CALL_DEPTH) throw fail('limit', wordsFor('limit'))
    if (context.deadlineAt <= now()) throw fail('timeout', wordsFor('timeout'))
    if (abandoned.aborted) throw fail('closed', wordsFor('closed'))
    const module = registry.lookup(code)
    if (module === null) throw fail('unavailable', wordsFor('unavailable'))
    const found = declared(code, fn)
    if (found === null) throw fail('invalid', `${fn} is not a function of this code`)
    const shape = registry.checkCall(code, fn, args)
    if (!shape.ok) throw fail('invalid', `${fn}: ${shape.reason}`)
    if (!internal && registry.isBrowserOnly(code, found.group)) throw fail('denied', wordsFor('denied'))
    // A page is metered by who it is; the browser's own call by the request it serves, so one page cannot drive unmetered work
    // to the person's node and the browser's other work does not share its bucket. A call that serves no request is not metered.
    // An integration's call that serves a request is metered by the chain's root as well, or one site looping lookups through a
    // resolver would empty the bucket every other site's nested reads through that resolver need.
    const rooted = !internal && context.onBehalfOf !== undefined && parsePrincipal(principal)?.kind === 'integration' ? `${context.onBehalfOf}\n` : ''
    const meter = internal ? (context.onBehalfOf === undefined ? null : `internal\n${principal}\n${context.onBehalfOf}\n${found.moduleCode}`) : `page\n${principal}\n${rooted}${found.moduleCode}`
    if (meter !== null && !take(meter, found.moduleCode, internal, principal)) throw fail('limit', wordsFor('limit'))
    const list = candidates(principal, code, fn, args, found.moduleCode, found.group, found.keyed, only)
    if (list.length === 0) throw fail('unavailable', wordsFor('unavailable'))
    // A cancel and a timeout end the wait, not necessarily the provider's work, so the work is counted until it ends: the limit on
    // calls in flight then bounds the work that can be started, not only the calls being waited for. The browser's own calls are
    // counted by principal and code, whatever request each serves, because a page can drive an internal caller (a payment or a
    // signing sheet) and the requests are as many as the page makes them.
    const heldKey = internal ? `internal\n${principal}\n${only ?? ''}\n${found.moduleCode}` : `page\n${principal}\n${rooted}${found.moduleCode}`

    const ticket = tracker?.start({
      caller: context.caller,
      ...(context.onBehalfOf === undefined ? {} : { onBehalfOf: context.onBehalfOf }),
      code,
      waitWords: module.waitWords
    })
    let crashed = false
    try {
      for (const provider of list) {
        if (context.deadlineAt <= now()) throw fail('timeout', wordsFor('timeout'))
        if ((running.get(heldKey) ?? 0) >= USE_LIMITS.inFlightPerCode) throw fail('limit', wordsFor('limit'))
        if (outcomes?.()?.asked(provider.id) === false) continue
        const asked = now()
        const controller = new AbortController()
        const handed: ProviderContext = { depth: context.depth, deadlineAt: context.deadlineAt, signal: controller.signal }
        parents.set(handed, context)
        if (internal) internals.add(handed)
        const work = new Promise<unknown>((resolve) => {
          resolve(provider.call(found.moduleCode, fn, args, handed))
        })
        hold(heldKey, work, context.deadlineAt)
        let value: unknown
        try {
          value = await settle(work, context, controller, abandoned)
        } catch (error) {
          if (abandoned.aborted) throw fail('closed', wordsFor('closed'))
          const kind = unreachable(error)
          if (!isOrivonErrorLike(error)) crashed = true
          // An adapter that gave up at the deadline answers `unavailable` as often as the router's own timer wins the race to `timeout`: both are a miss.
          // A refusal that came well before the deadline is not: a node that refuses a bad request is answering well, whatever code the refusal wears.
          const late = (kind === 'timeout' || kind === 'unavailable') && now() + CLOCK_SLACK_MS >= context.deadlineAt
          if (late && context.deadlineAt - asked >= MIN_BUDGET_TO_STRIKE_MS) outcomes?.()?.missed(provider.id, asked)
          if (late && kind === 'unavailable') throw fail('timeout', wordsFor('timeout'))
          if (kind === 'unavailable') continue
          const refusal = fail(kind, wordsFor(kind))
          throw kind === 'limit' && isAddressHeld(error) ? addressHeld(refusal) : refusal
        }
        if (!answered(code, found.moduleCode, fn, value)) throw unreadableAnswer(fail('invalid', wordsFor('invalid')))
        outcomes?.()?.answered(provider.id)
        return value
      }
      const unanswered = fail('unavailable', wordsFor('unavailable'))
      throw crashed ? providerCrashed(unanswered) : unanswered
    } finally {
      ticket?.end()
    }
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

  const forBroker: UseRouter = {
    // Whatever the principal says, this door counts what a page may use: internal power is only `callInternal`.
    hasProvider: (code, caller) => hasProviderFor(code, false, caller),
    // A principal that merely looks internal gets no more here than a page: internal power is only `callInternal`.
    call: (call: UseCall, abandoned: AbortSignal) => route(call.caller, call.code, call.fn, call.args, call, abandoned, false)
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
            ...(internals.has(context) ? { internal: true as const } : {}),
            ...(lines.has(served) ? { progress: lines.get(served) as LineSink } : {})
          }
    },
    hasProvider: (code, caller) => hasProviderFor(code, isInternalPrincipal(caller), caller),
    async callInternal (principal, code, fn, args, options) {
      if (!isInternalPrincipal(principal)) throw fail('denied', wordsFor('denied'))
      const found = declared(code, fn)
      if (found === null) throw fail(registry.lookup(code) === null ? 'unavailable' : 'invalid', 'no such function')
      const started = now()
      let context: CallContext
      if (options.parent !== undefined) {
        const parent = parents.get(options.parent as ProviderContext) ?? ('caller' in options.parent ? options.parent : undefined)
        if (parent === undefined) throw fail('invalid', wordsFor('invalid'))
        const next = nested(parent, principal, started)
        if (!next.ok) throw fail(next.code, wordsFor(next.code))
        context = { ...next.context, deadlineAt: Math.min(next.context.deadlineAt, started + Math.min(found.deadlineMs, USE_LIMITS.maxCallMs)) }
      } else {
        context = topLevel(principal, started, found.deadlineMs, options.onBehalfOf, options.sender, options.sender === undefined ? options.background : undefined)
        if (options.progress !== undefined) lines.set(context, options.progress)
      }
      return await route(principal, code, fn, args, context, options.signal ?? new AbortController().signal, true, options.provider)
    }
  }
}
