// What the host does with the rows of a group: the chain of a name (`name-chain.ts`) built from the list main sent, the one resolver each top-level domain
// a protocol serves gets in its place, and the question a front asks, "what becomes of this host". A row asks for itself: an installed resolver through main,
// and the host's own resolvers of the namespace (Orivon's ENS) for the row main marked as theirs. The order is the person's; nothing here knows who is built in.

import type { NameOutcome } from '../name-outcome.js'
import type { NameRowState } from '../name-router.js'
import { defineProtocol } from '../protocol.js'
import type { Protocol } from '../protocol.js'
import type { StepReport } from '../resolution/progress.js'
import type { NameResolver, Namespace, ResolveOptions } from '../resolution/providers.js'
import { ResolutionError, mostSpecificFailure } from '../resolution/records.js'
import type { NameRecord } from '../resolution/records.js'
import { deadlineSignal, unlessAborted } from '../resolution/timing.js'
import { chainTitle, isChainAvailable, outcomeOf, walkChain } from './name-chain.js'
import type { AskRow, ChainEnd, ChainRow } from './name-chain.js'
import { INSTALLED_RESOLVER_ID, createRowAsker } from './integration-resolver.js'
import type { IntegrationNames } from './integration-names.js'
import { isEngineEntry } from './protocol.js'
import type { NameChainEntry } from './protocol.js'

export interface IntegrationNamesRoute {
  /** The protocols serve a website in a tunnel's profile. */
  readonly tunnelled: boolean
  readonly allowLoopback: boolean
  /** How long a name may take in all on this route. */
  readonly budgetMs: () => number
  /** Where a word to the person who reads the log goes. */
  readonly log: (message: string) => void
}

export interface NameChains {
  /** `protocols` with the one resolver of each top-level domain they serve replaced by the chain of the domain's group. */
  readonly protocols: readonly Protocol[]
  /** What becomes of `host`: the chain of its group, walked as far as it goes. The one walk of a name in progress is shared by every question about it. */
  readonly outcome: (host: string, signal?: AbortSignal) => Promise<NameOutcome>
}

/** How long the answer of a walk waits for the mount that follows it, so that a name a front asked about is resolved once. A host that is not mounted in this time is walked again. */
export const HANDOFF_TTL_MS = 15_000
/** The most answers waiting for a mount: a page can name any number of hosts. */
export const MAX_HANDOFFS = 64

const HOST_NAME = /^[a-z0-9.-]{1,253}$/
const OTHER_STOPS = /[。．｡]/g
const NUMERIC_LAST_LABEL = /^(?:\d+|0x[0-9a-f]*)$/

/** A host as the chain reads it: an address or a single label is the engine's, a spelling no name has is refused, and any other is a name of the namespace its last label makes. */
type Spelled =
  | { readonly kind: 'engine' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'name', readonly name: string, readonly namespace: Namespace }

function spell (host: string): Spelled {
  const text = host.toLowerCase().replace(OTHER_STOPS, '.')
  if (text.includes(':') || text.startsWith('[')) return { kind: 'engine' }
  if (!HOST_NAME.test(text)) return { kind: 'invalid' }
  const labels = text.split('.')
  if (labels.length === 1) return { kind: 'engine' }
  if (labels.includes('')) return { kind: 'invalid' }
  const last = labels[labels.length - 1] ?? ''
  return NUMERIC_LAST_LABEL.test(last) ? { kind: 'engine' } : { kind: 'name', name: text, namespace: `.${last}` }
}

function failureOf (error: unknown): ResolutionError {
  return error instanceof ResolutionError ? error : new ResolutionError('unavailable', error instanceof Error ? error.message : String(error))
}

/** One failure for several resolvers of one row that failed: the most specific of them, with every reason. */
function combined (failures: readonly ResolutionError[]): ResolutionError {
  const [first] = failures
  if (failures.length === 1 && first !== undefined) return first
  return new ResolutionError(mostSpecificFailure(failures.map((failure) => failure.failure)), failures.map((failure) => failure.message).join('; '), failures.every((failure) => failure.sourceFault))
}

/**
 * The row the host's own resolvers of a namespace answer, asked in the order the protocol lists them. The first with records answers. A resolver nothing proves
 * (`unprovenAnswerBy`) that found nothing makes the nothing final; every other failure is the row's failure, and only a plain "not found" lets the chain go on.
 */
function askOwn (resolvers: readonly NameResolver[], namespace: string): AskRow {
  return async (name, signal, report, options) => {
    if (resolvers.length === 0) throw new ResolutionError('unavailable', `this build has no resolver of its own for ${namespace} names`)
    const failures: ResolutionError[] = []
    let unproven = false
    for (const resolver of resolvers) {
      if (resolver.available?.() === false) continue
      try {
        const records = await resolver.resolve(name, signal, report, options)
        if (records.length > 0) return { kind: 'records', records, answeredBy: resolver.id }
        unproven ||= resolver.unprovenAnswerBy?.(records) !== undefined
      } catch (error) {
        signal.throwIfAborted()
        const failure = failureOf(error)
        unproven ||= resolver.unprovenAnswerBy?.(failure) !== undefined
        failures.push(failure)
      }
    }
    if (!failures.every((failure) => failure.failure === 'not-found')) throw combined(failures)
    return unproven ? { kind: 'nothing', unproven: true, ...(failures.length > 0 && { failure: combined(failures) }) } : { kind: 'nothing' }
  }
}

/** The group a namespace's names are asked of: the rows of its own group, else the rows of `*`. The host's own resolvers of a namespace whose group has no row are asked alone, as the list before the first one does. */
function groupOf (entries: readonly NameChainEntry[], namespace: Namespace, hasOwn: boolean): readonly NameChainEntry[] | 'own' {
  const mine = entries.filter((entry) => entry.namespace === namespace)
  if (mine.length > 0) return mine
  return hasOwn ? 'own' : entries.filter((entry) => entry.namespace === '*')
}

export function createNameChains (protocols: readonly Protocol[], names: IntegrationNames, route: IntegrationNamesRoute): NameChains {
  const askerOf = createRowAsker({ asker: names.asker, tunnelled: route.tunnelled, allowLoopback: route.allowLoopback, budgetMs: route.budgetMs, log: route.log })
  const ownOf = (namespace: Namespace): readonly NameResolver[] => protocols.flatMap((protocol) => protocol.resolvers).filter((resolver) => resolver.namespaces.includes(namespace))
  /** What the host has kept from the walk of a name for the mount that follows it, and the walks in progress. */
  const handed = new Map<string, { readonly end: ChainEnd, readonly at: number }>()
  const walking = new Map<string, Promise<ChainEnd>>()
  let generation = 0
  names.onChange(() => {
    generation++
    handed.clear()
    walking.clear()
  })

  function rowsOf (namespace: Namespace): ChainRow[] {
    const own = ownOf(namespace)
    const group = groupOf(names.entries(), namespace, own.length > 0)
    const ownRow = (state: NameRowState): ChainRow => ({ kind: 'integration', state, name: own.map((resolver) => resolver.title ?? resolver.id).join(', then '), own: true, ask: askOwn(own, namespace) })
    if (group === 'own') return [ownRow('on')]
    return group.map((entry): ChainRow => {
      if (isEngineEntry(entry)) return { kind: 'engine', state: entry.state ?? 'on' }
      const state = entry.state ?? 'on'
      return entry.own === true ? ownRow(state) : { kind: 'integration', state, name: entry.name, ask: askerOf(entry) }
    })
  }

  /** The end of `name`'s chain: what a mount's walk of it ends in, or the one a front's question left for it. */
  async function endOf (name: string, namespace: Namespace, signal: AbortSignal, report: StepReport | undefined, options: ResolveOptions | undefined): Promise<ChainEnd> {
    const waited = handed.get(name)
    if (waited !== undefined) {
      handed.delete(name)
      // Only a walk made as a load makes it: one that follows no offchain lookup, or was told to, is a different question.
      if (options === undefined && Date.now() - waited.at < HANDOFF_TTL_MS) return waited.end
    }
    return await walkChain(rowsOf(namespace), name, { signal, ...(report === undefined ? {} : { report }), ...(options === undefined ? {} : { options }) })
  }

  /** The resolver of a namespace that stands for its whole group. */
  function resolverOf (namespace: Namespace): NameResolver {
    const answered = new WeakMap<object, string>()
    const canonicalName = ownOf(namespace).find((resolver) => resolver.canonicalName !== undefined)?.canonicalName
    return {
      id: INSTALLED_RESOLVER_ID,
      // Read at each resolution: the rows asked go by their own names, the installed ones by the kind when there are several in a row.
      get title () { return chainTitle(rowsOf(namespace)) },
      namespaces: [namespace],
      ...(canonicalName !== undefined && { canonicalName }),
      answeredBy: (records) => answered.get(records) ?? INSTALLED_RESOLVER_ID,
      available: () => isChainAvailable(rowsOf(namespace)),
      async resolve (name, signal = new AbortController().signal, report, options): Promise<NameRecord[]> {
        const end = await endOf(name, namespace, signal, report, options)
        switch (end.kind) {
          case 'records': {
            const records = [...end.records]
            answered.set(records, end.answeredBy)
            return records
          }
          case 'stop': throw end.error
          case 'engine': throw new ResolutionError('unavailable', `${name} is a name the browser's own networking takes, not one a name resolver serves`)
          case 'addresses': throw new ResolutionError('unavailable', `${name} is at the address of a server, which Orivon does not serve pages from`)
        }
      }
    }
  }

  /**
   * The walk of `name` a front asked about, shared by every question while it runs; its end waits for the mount that follows. A question that comes while an
   * answer that is no stop waits is given that answer: a stop is walked again, since the person who sees one tries again to see whether it lasts.
   */
  function walkFor (name: string, namespace: Namespace): Promise<ChainEnd> {
    const kept = walking.get(name)
    if (kept !== undefined) return kept
    const waited = handed.get(name)
    if (waited !== undefined && waited.end.kind !== 'stop' && Date.now() - waited.at < HANDOFF_TTL_MS) return Promise.resolve(waited.end)
    const started = generation
    const limit = deadlineSignal(new AbortController().signal, route.budgetMs())
    const run = (async (): Promise<ChainEnd> => {
      try {
        return await walkChain(rowsOf(namespace), name, { signal: limit.signal })
      } catch (error) {
        const slow = limit.timeout.aborted
        const failure = slow ? new ResolutionError('unavailable', `${name} took longer than a name may take`) : failureOf(error)
        return { kind: 'stop', reason: failure.failure, error: failure }
      } finally {
        limit.dispose()
      }
    })().then((end) => {
      if (walking.get(name) === run) walking.delete(name)
      if (started === generation) {
        handed.delete(name)
        handed.set(name, { end, at: Date.now() })
        while (handed.size > MAX_HANDOFFS) {
          const oldest = handed.keys().next()
          if (oldest.done === true) break
          handed.delete(oldest.value)
        }
      }
      return end
    })
    walking.set(name, run)
    return run
  }

  return {
    protocols: protocols.map((protocol) => {
      if (protocol.descriptor.topLevelDomains.length === 0) return protocol
      const namespaces = protocol.descriptor.topLevelDomains.map((domain) => `.${domain}` as Namespace)
      const kept = protocol.resolvers.flatMap((resolver) => {
        const left = resolver.namespaces.filter((namespace) => !namespaces.includes(namespace))
        return left.length === 0 ? [] : [{ ...resolver, namespaces: left }]
      })
      return defineProtocol(protocol.descriptor, { resolvers: [...kept, ...namespaces.map(resolverOf)], sources: protocol.sources })
    }),
    async outcome (host, signal) {
      const spelled = spell(host)
      if (spelled.kind === 'engine') return { kind: 'engine' }
      if (spelled.kind === 'invalid') return { kind: 'stop', reason: 'invalid-name' }
      return outcomeOf(await unlessAborted(walkFor(spelled.name, spelled.namespace), signal))
    }
  }
}
