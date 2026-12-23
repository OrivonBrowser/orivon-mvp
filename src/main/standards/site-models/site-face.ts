// The providers of `LLM_0_1` as a site is given them. A site is offered one list of models in the browser's own ids and is answered by the first connection in the person's
// order that offers the model it named, so each provider is handed out behind a wrapper that reads the site's ids, passes the provider its own, and answers `models` with the
// list of all of them. An integration the person installed and the browser's own callers are handed the providers as they are. README.md's Design notes say why.
import { fail } from '../../../broker/errors.js'
import { parsePrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { CodeProvider, ProviderContext, ProviderTable } from '../standard-router.js'
import { paymentWalk } from '../who-pays.js'
import type { PaymentWalk } from '../who-pays.js'
import { listFor, rawIdOf } from './site-listing.js'
import type { Listed, SiteScope } from './site-listing.js'

const MODEL_CODE = 'LLM_0_1'

/** How long a provider that has not listed its models is waited for: the others are listed without it, and a call that names a model ends at it. */
export const SOURCE_WAIT_MS = 5_000

/** What stands for the list of a provider that did not give one in time. */
const LATE = 'late'

export interface FaceDeps {
  /** The key the ids of unknown models are made from (`site-key.ts`). */
  readonly key: () => Promise<Uint8Array>
}

/** What one call of a site shares among the providers it walks: who asks, the rule about who pays, and what each provider has listed. */
interface Round {
  readonly caller: Principal
  readonly providers: readonly CodeProvider[]
  readonly walk: PaymentWalk
  readonly lists: Map<string, Promise<readonly unknown[] | typeof LATE | undefined>>
  scope?: Promise<SiteScope>
  listing?: Promise<readonly Listed[]>
}

/** Callers that are the person's own: an integration they installed and the browser itself. */
function isOwnCaller (caller: Principal): boolean {
  const kind = parsePrincipal(caller)?.kind
  return kind === 'integration' || kind === 'internal'
}

const refusal = (): Error => fail('unavailable', 'no model here can answer this')
const isUnavailable = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'unavailable'

export function faceTable (inner: ProviderTable, deps: FaceDeps): ProviderTable {
  function scopeOf (round: Round): Promise<SiteScope> {
    round.scope ??= (async () => {
      return { caller: round.caller, key: await deps.key() }
    })()
    return round.scope
  }

  /** What `provider` lists, `LATE` when it does not in time, or undefined when it cannot. Asked once for each call of a site. */
  function rawList (round: Round, provider: CodeProvider, context: ProviderContext): Promise<readonly unknown[] | typeof LATE | undefined> {
    const held = round.lists.get(provider.id)
    if (held !== undefined) return held
    const asked = (async (): Promise<readonly unknown[] | typeof LATE | undefined> => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const late = new Promise<typeof LATE>((resolve) => { timer = setTimeout(() => { resolve(LATE) }, SOURCE_WAIT_MS) })
        const answer = await Promise.race([provider.call(MODEL_CODE, 'models', [], context), late])
        return answer === LATE || Array.isArray(answer) ? answer as unknown[] | typeof LATE : undefined
      } catch {
        return undefined
      } finally {
        clearTimeout(timer)
      }
    })()
    round.lists.set(provider.id, asked)
    return asked
  }

  /** The list a site is offered: the lists of every provider of the round, as one. */
  function listingOf (round: Round, context: ProviderContext): Promise<readonly Listed[]> {
    round.listing ??= (async () => {
      const scope = await scopeOf(round)
      const sources = await Promise.all(round.providers.map(async (provider) => {
        const entries = await rawList(round, provider, context)
        return { id: provider.id, entries: entries === undefined || entries === LATE ? [] : entries }
      }))
      return listFor(scope, sources)
    })()
    return round.listing
  }

  async function models (round: Round, context: ProviderContext): Promise<unknown> {
    const listed = await listingOf(round, context).catch(() => [])
    if (listed.length === 0) throw refusal()
    return listed.map(({ entry }) => ({ ...entry }))
  }

  /** The request with the model named in the provider's own id, or undefined when this provider does not offer it. A request that names no model is the provider's to answer. */
  async function translated (round: Round, provider: CodeProvider, args: readonly unknown[], context: ProviderContext): Promise<readonly unknown[] | undefined> {
    const request = args[0] as { readonly model?: string }
    if (request.model === undefined) return args
    const entries = await rawList(round, provider, context)
    // It may offer the model and be paid by a plan, and how a provider is paid is not said to the browser: the call ends here, and is not moved to one that may bill for it.
    if (entries === LATE) throw fail('limit', 'a provider did not say in time which models it offers')
    if (entries === undefined) {
      round.walk.missed(provider)
      return undefined
    }
    const scope = await scopeOf(round).catch(() => undefined)
    if (scope === undefined) return undefined
    const own = rawIdOf(listFor(scope, [{ id: provider.id, entries }]).find(({ entry }) => entry.id === request.model), provider.id)
    return own === undefined ? undefined : [{ ...request, model: own }, ...args.slice(1)]
  }

  /** The provider's stream, watched for a failure before its first item, which is a miss for the rule about who pays. */
  function watched (answer: unknown, miss: () => void): unknown {
    const method = typeof answer === 'object' && answer !== null ? (answer as Partial<AsyncIterable<unknown>>)[Symbol.asyncIterator] : undefined
    if (typeof method !== 'function') return answer
    const iterator = method.call(answer) as AsyncIterator<unknown, unknown, undefined>
    let yielded = false
    const stream: AsyncIterableIterator<unknown, unknown, undefined> = {
      [Symbol.asyncIterator]: () => stream,
      async next () {
        try {
          const step = await iterator.next()
          if (step.done !== true) yielded = true
          return step
        } catch (error) {
          if (!yielded && isUnavailable(error)) miss()
          throw error
        }
      },
      return: async (value?: unknown) => iterator.return === undefined ? { done: true, value } : await iterator.return(value)
    }
    return stream
  }

  async function respond (round: Round, provider: CodeProvider, args: readonly unknown[], context: ProviderContext): Promise<unknown> {
    // The rule about who pays is the router's own (`who-pays.ts`), kept here because the router sees one wrapper in place of each provider and must not count a
    // provider that does not offer the model as a plan that missed.
    if (!round.walk.passes(provider)) throw refusal()
    const routed = await translated(round, provider, args, context)
    if (routed === undefined) throw refusal()
    let answer: unknown
    try {
      answer = await provider.call(MODEL_CODE, 'respond', routed, context)
    } catch (error) {
      if (isUnavailable(error)) round.walk.missed(provider)
      throw error
    }
    return watched(answer, () => { round.walk.missed(provider) })
  }

  function facing (provider: CodeProvider, round: Round): CodeProvider {
    return {
      id: provider.id,
      name: provider.name,
      where: provider.where,
      codes: provider.codes,
      ...provider.keys === undefined ? {} : { keys: provider.keys },
      ...provider.groups === undefined ? {} : { groups: provider.groups },
      ...provider.meterOverhead === undefined ? {} : { meterOverhead: provider.meterOverhead },
      call: async (code, fn, args, context) => {
        if (fn === 'models') return await models(round, context)
        if (fn === 'respond') return await respond(round, provider, args, context)
        return await provider.call(code, fn, args, context)
      }
    }
  }

  return {
    coreFor: (code) => inner.coreFor(code),
    providersFor (code, caller) {
      const providers = inner.providersFor(code, caller)
      if (code !== MODEL_CODE || caller === undefined || isOwnCaller(caller)) return providers
      const round: Round = { caller, providers, walk: paymentWalk(), lists: new Map() }
      return providers.map((provider) => facing(provider, round))
    }
  }
}
