// Routes one call of a standard code to the provider that answers it: the person's order for the code, the
// providers of a keyed call's namespace, the core's own providers for a code the core answers. A page's call and
// the browser's own call take different doors: only `callInternal` reaches a browser-only function, and the
// router the broker holds has no way to make one. The router never tells a caller which provider answered.

import { fail } from '../../broker/errors.js'
import { isInternalPrincipal, type Principal } from '../../broker/policy/principal.js'
import type { OrivonErrorCode } from '../../contracts/index.js'
import { MAX_CALL_DEPTH, nested, topLevel, type CallContext } from '../../standards/call-context.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { UseCall, UseRouter } from '../../broker/use-contracts.js'
import type { CallTracker } from './call-tracker.js'

/** What a provider is handed with a call: the call's context and a signal that fires when the answer is no longer wanted. */
export interface ProviderContext extends CallContext {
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
  call (code: string, fn: string, args: readonly unknown[], context: ProviderContext): Promise<unknown>
}

/** Who may answer a code. The table holds the person's order; the core's own providers are listed apart, so an integration cannot claim to be one. */
export interface ProviderTable {
  /** The providers of a module code in the person's order. */
  providersFor (code: string): readonly CodeProvider[]
  /** The providers the browser itself registered for the module code, which answer its coreAnswered codes and groups. */
  coreFor (code: string): readonly CodeProvider[]
}

export interface InternalCallOptions {
  /** Whom the chain serves ("the load of bisq.eth"). */
  readonly onBehalfOf?: string
  /** Ask exactly this provider, with no fallback. */
  readonly provider?: string
  /** The call this one is made inside: one level deeper, with what is left of its deadline. */
  readonly parent?: CallContext
  /** Fires when the answer is no longer wanted. */
  readonly signal?: AbortSignal
}

export interface StandardRouter extends UseRouter {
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
}

/** A principal's bucket on one code holds this many calls, and gains `REFILL_PER_SECOND` a second. */
export const BUCKET_CAPACITY = 64
export const REFILL_PER_SECOND = 8

const FORWARDED: ReadonlySet<string> = new Set<OrivonErrorCode>(['unavailable', 'timeout', 'denied', 'limit', 'invalid'])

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

interface Bucket { tokens: number, at: number }

export function createStandardRouter ({ registry, providers, now, tracker }: StandardRouterOptions): StandardRouter {
  const buckets = new Map<string, Bucket>()

  function take (principal: Principal, code: string): boolean {
    const time = now()
    const key = `${principal}\n${code}`
    const bucket = buckets.get(key) ?? { tokens: BUCKET_CAPACITY, at: time }
    bucket.tokens = Math.min(BUCKET_CAPACITY, bucket.tokens + Math.max(0, time - bucket.at) * REFILL_PER_SECOND / 1000)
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

  /** A bucket that has refilled completely is the same as no bucket. */
  function sweep (time: number): void {
    for (const [key, bucket] of buckets) {
      if (bucket.tokens + Math.max(0, time - bucket.at) * REFILL_PER_SECOND / 1000 >= BUCKET_CAPACITY) buckets.delete(key)
    }
  }

  function declared (code: string, fn: string): { moduleCode: string, group: string, keyed: boolean, deadlineMs: number } | null {
    const module = registry.lookup(code)
    if (module === null || !Object.hasOwn(module.functions, fn) || !registry.functionsFor(code).includes(fn)) return null
    const spec = module.functions[fn]
    return spec === undefined ? null : { moduleCode: module.code, group: spec.group, keyed: module.keyedBy !== undefined && spec.args.some((arg) => arg.name === module.keyedBy?.arg), deadlineMs: spec.deadlineMs }
  }

  /** The providers that may answer this call, in the order to ask them. */
  function candidates (code: string, fn: string, args: readonly unknown[], moduleCode: string, group: string, keyed: boolean, only: string | undefined): readonly CodeProvider[] {
    const table = registry.isCoreAnswered(code, group) ? providers.coreFor(moduleCode) : providers.providersFor(moduleCode)
    let key: string | null = null
    if (keyed) {
      const routing = registry.keyOf(code, fn, args)
      if (routing === null) throw fail('invalid', wordsFor('invalid'))
      key = routing.kind === 'namespace' ? `.${routing.value.slice(routing.value.lastIndexOf('.') + 1).toLowerCase()}` : routing.value.toLowerCase()
    }
    return table.filter((provider) =>
      provider.codes.includes(moduleCode) &&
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
    if (!internal && !take(principal, found.moduleCode)) throw fail('limit', wordsFor('limit'))
    const list = candidates(code, fn, args, found.moduleCode, found.group, found.keyed, only)
    if (list.length === 0) throw fail('unavailable', wordsFor('unavailable'))

    const ticket = tracker?.start({
      caller: context.caller,
      ...(context.onBehalfOf === undefined ? {} : { onBehalfOf: context.onBehalfOf }),
      code,
      waitWords: module.waitWords
    })
    try {
      for (const provider of list) {
        if (context.deadlineAt <= now()) throw fail('timeout', wordsFor('timeout'))
        const controller = new AbortController()
        const work = new Promise<unknown>((resolve) => {
          resolve(provider.call(found.moduleCode, fn, args, { ...context, signal: controller.signal }))
        })
        let value: unknown
        try {
          value = await settle(work, context, controller, abandoned)
        } catch (error) {
          if (abandoned.aborted) throw fail('closed', wordsFor('closed'))
          const kind = unreachable(error)
          if (kind === 'unavailable') continue
          throw fail(kind, wordsFor(kind))
        }
        if (!answered(code, found.moduleCode, fn, value)) throw fail('invalid', wordsFor('invalid'))
        return value
      }
      throw fail('unavailable', wordsFor('unavailable'))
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

  function hasProvider (code: string, caller: Principal): boolean {
    const module = registry.lookup(code)
    if (module === null) return false
    const internal = isInternalPrincipal(caller)
    return registry.groupsFor(code).some((group) => {
      if (!internal && registry.isBrowserOnly(code, group)) return false
      const table = registry.isCoreAnswered(code, group) ? providers.coreFor(module.code) : providers.providersFor(module.code)
      return table.some((provider) => provider.codes.includes(module.code))
    })
  }

  const forBroker: UseRouter = {
    hasProvider,
    // A principal that merely looks internal gets no more here than a page: internal power is only `callInternal`.
    call: (call: UseCall, abandoned: AbortSignal) => route(call.caller, call.code, call.fn, call.args, call, abandoned, false)
  }

  return {
    ...forBroker,
    forBroker,
    async callInternal (principal, code, fn, args, options) {
      if (!isInternalPrincipal(principal)) throw fail('denied', wordsFor('denied'))
      let context: CallContext
      if (options.parent !== undefined) {
        const next = nested(options.parent, principal, now())
        if (!next.ok) throw fail(next.code, wordsFor(next.code))
        context = next.context
      } else {
        const found = declared(code, fn)
        if (found === null) throw fail(registry.lookup(code) === null ? 'unavailable' : 'invalid', 'no such function')
        context = topLevel(principal, now(), found.deadlineMs, options.onBehalfOf)
      }
      return await route(principal, code, fn, args, context, options.signal ?? new AbortController().signal, true, options.provider)
    }
  }
}
