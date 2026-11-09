// The installed name resolvers as the host holds them: the list main sent (`HostConfig.nameResolvers`, then `name-resolvers` while the host
// runs), the way to ask them, and the resolver each top-level domain a protocol serves gets. A resolver for `.eth` is asked after the built-in
// protocol's own, and only when they found nothing; one for any other namespace joins the protocol that serves it (`installed-names`).

import { defineProtocol } from '../protocol.js'
import type { Protocol } from '../protocol.js'
import { MAX_NODE_NAME, ResolutionError, integrationSourceName, mostSpecificFailure } from '../resolution/records.js'
import type { NameResolver, Namespace } from '../resolution/providers.js'
import { createIntegrationResolver } from './integration-resolver.js'
import type { NodeAsker } from './node-asker.js'
import { MAX_NAME_RESOLVERS, NAME_HANDLE_PATTERN } from './protocol.js'
import type { FromHost, NameResolverEntry } from './protocol.js'

export interface IntegrationNames {
  /** The resolvers of the person's order. */
  readonly entries: () => readonly NameResolverEntry[]
  /** The person's order changed. */
  readonly set: (entries: readonly NameResolverEntry[]) => void
  /** The way to the resolvers, which only main reaches; the asker the host's other calls to main go through. */
  readonly asker: Pick<NodeAsker, 'ask'>
}

const NAMESPACE = /^\.[a-z0-9-]{1,63}$/
const UNSHOWABLE = /[\p{Cc}\p{Cf}]/u

/** The entries of `list` that are what main sends, at most the most there may be: a malformed one is not a resolver to ask. */
function wellFormed (list: readonly unknown[]): NameResolverEntry[] {
  const seen = new Set<string>()
  const kept: NameResolverEntry[] = []
  for (const item of list.slice(0, MAX_NAME_RESOLVERS)) {
    const found = item as Partial<Record<keyof NameResolverEntry, unknown>> | null
    if (typeof found?.namespace !== 'string' || !NAMESPACE.test(found.namespace) || typeof found.handle !== 'string' || !NAME_HANDLE_PATTERN.test(found.handle) || seen.has(found.handle)) continue
    if (typeof found.name !== 'string' || found.name.length === 0 || found.name.length > MAX_NODE_NAME || UNSHOWABLE.test(found.name) || typeof found.reaches !== 'boolean') continue
    seen.add(found.handle)
    // The name is cleaned and qualified again here: a resolver is never shown as one of Orivon's own sources, whatever the list said.
    kept.push({ namespace: found.namespace, handle: found.handle, name: integrationSourceName(found.name), reaches: found.reaches })
  }
  return kept
}

export function createIntegrationNames (initial: readonly NameResolverEntry[] | undefined, asker: Pick<NodeAsker, 'ask'>): IntegrationNames {
  let entries = wellFormed(initial ?? [])
  return { entries: () => entries, set: (next) => { entries = wellFormed(next) }, asker }
}

export interface IntegrationNamesRoute {
  /** The protocols serve a website in a tunnel's profile. */
  readonly tunnelled: boolean
  readonly allowLoopback: boolean
  /** How long a name may take in all on this route. */
  readonly budgetMs: () => number
}

/** What a built-in resolver's failure was, as an error: a bug is not an answer, so it counts as "could not answer". */
function failureOf (error: unknown): ResolutionError {
  return error instanceof ResolutionError ? error : new ResolutionError('unavailable', error instanceof Error ? error.message : String(error))
}

/**
 * The built-in resolvers of a namespace and then the installed one, as one resolver. The installed resolver is asked only when every built-in one
 * found nothing for the name (`not-found`, or an empty list): a failed proof (`unverifiable`), a light client that is off or not synced yet, and
 * an answer about the name itself (`invalid-name`, `unsupported`) are final, because a resolver nothing proves would otherwise answer in place
 * of one that detected a lie or could not be asked. So is the nothing an Ethereum node that does not prove its answers found: its word is no more than
 * the installed resolver's, and the two together would take a name the light client never saw. The registry alone would pass to it after any failure.
 */
export function afterBuiltIn (builtIn: readonly NameResolver[], installed: NameResolver): NameResolver {
  const answered = new WeakMap<object, string>()
  const canonicalName = builtIn.find((resolver) => resolver.canonicalName !== undefined)?.canonicalName
  return {
    id: installed.id,
    // The built-in resolvers asked first and the installed one after them, as the person reads the order they are asked in.
    get title () {
      const asked = builtIn.filter((resolver) => resolver.available?.() !== false).map((resolver) => resolver.title ?? resolver.id)
      if (installed.available?.() !== false) asked.push(installed.title ?? installed.id)
      return asked.join(', then ')
    },
    namespaces: installed.namespaces,
    ...(canonicalName !== undefined && { canonicalName }),
    answeredBy: (records) => answered.get(records) ?? installed.id,
    available: () => installed.available?.() !== false || builtIn.some((resolver) => resolver.available?.() !== false),
    async resolve (name, signal = new AbortController().signal, report, options) {
      const failures: ResolutionError[] = []
      let unproven = false
      for (const resolver of builtIn) {
        if (resolver.available?.() === false) continue
        try {
          const records = await resolver.resolve(name, signal, report, options)
          if (records.length > 0) {
            answered.set(records, resolver.id)
            return records
          }
          unproven ||= resolver.unprovenAnswerBy?.(records) !== undefined
        } catch (error) {
          signal.throwIfAborted()
          const failure = failureOf(error)
          unproven ||= resolver.unprovenAnswerBy?.(failure) !== undefined
          failures.push(failure)
        }
      }
      if (!unproven && failures.every((failure) => failure.failure === 'not-found') && installed.available?.() !== false) {
        // The built-in resolvers' last line and fraction are not the installed resolver's: its own line replaces them before it says one.
        report?.(`Asking ${installed.title ?? installed.id}`)
        return await installed.resolve(name, signal, report, options)
      }
      const [first] = failures
      if (first === undefined) return []
      if (failures.length === 1) throw first
      throw new ResolutionError(mostSpecificFailure(failures.map((failure) => failure.failure)), failures.map((failure) => failure.message).join('; '), failures.every((failure) => failure.sourceFault))
    }
  }
}

/**
 * `protocols`, each of whose top-level domains also has the resolver of the installed resolvers for it. The resolver is always there and
 * counts for nothing while no installed resolver is on for its namespace (`available`), so a resolver installed later is asked at once.
 * Where the protocol has resolvers of its own for the namespace, the installed one comes after them in one resolver (`afterBuiltIn`).
 */
export function withIntegrationNames (protocols: readonly Protocol[], names: IntegrationNames, route: IntegrationNamesRoute): readonly Protocol[] {
  return protocols.map((protocol) => {
    if (protocol.descriptor.topLevelDomains.length === 0) return protocol
    const wrapped = new Set<Namespace>()
    const mine = protocol.descriptor.topLevelDomains.map((domain) => {
      const namespace = `.${domain}` as Namespace
      const installed = createIntegrationResolver({ namespace, entries: names.entries, asker: names.asker, ...route })
      const builtIn = protocol.resolvers.filter((resolver) => resolver.namespaces.includes(namespace))
      if (builtIn.length === 0) return installed
      wrapped.add(namespace)
      return afterBuiltIn(builtIn, installed)
    })
    const kept = protocol.resolvers.flatMap((resolver) => {
      const left = resolver.namespaces.filter((namespace) => !wrapped.has(namespace))
      return left.length === 0 ? [] : [{ ...resolver, namespaces: left }]
    })
    return defineProtocol(protocol.descriptor, { resolvers: [...kept, ...mine], sources: protocol.sources })
  })
}
