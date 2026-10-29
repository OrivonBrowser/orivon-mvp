// The installed name resolvers as the host holds them: the list main sent (`HostConfig.nameResolvers`, then `name-resolvers` while the host
// runs), the way to ask them, and the resolver each top-level domain a protocol serves gets. A resolver for `.eth` joins the built-in
// protocol's list after the built-in one; one for any other namespace joins the protocol that serves it (`installed-names`).

import { defineProtocol } from '../protocol.js'
import type { Protocol } from '../protocol.js'
import { MAX_NODE_NAME, integrationSourceName } from '../resolution/records.js'
import type { Namespace } from '../resolution/providers.js'
import { createIntegrationResolver } from './integration-resolver.js'
import { createNamesAsker } from './names-asker.js'
import type { NamesAsker } from './names-asker.js'
import { MAX_NAME_RESOLVERS, NAME_HANDLE_PATTERN } from './protocol.js'
import type { FromHost, NameResolverEntry } from './protocol.js'

export interface IntegrationNames {
  /** The resolvers of the person's order. */
  readonly entries: () => readonly NameResolverEntry[]
  /** The person's order changed. */
  readonly set: (entries: readonly NameResolverEntry[]) => void
  /** Main's answers to the calls the host made. */
  readonly asker: NamesAsker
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

export function createIntegrationNames (initial: readonly NameResolverEntry[] | undefined, post: (message: FromHost) => void): IntegrationNames {
  let entries = wellFormed(initial ?? [])
  return { entries: () => entries, set: (next) => { entries = wellFormed(next) }, asker: createNamesAsker(post) }
}

export interface IntegrationNamesRoute {
  /** The protocols serve a website in a tunnel's profile. */
  readonly tunnelled: boolean
  readonly allowLoopback: boolean
  /** How long a name may take in all on this route. */
  readonly budgetMs: () => number
}

/**
 * `protocols`, each of whose top-level domains also has the resolver of the installed resolvers for it. The resolver is always there and
 * counts for nothing while no installed resolver is on for its namespace (`available`), so a resolver installed later is asked at once.
 */
export function withIntegrationNames (protocols: readonly Protocol[], names: IntegrationNames, route: IntegrationNamesRoute): readonly Protocol[] {
  return protocols.map((protocol) => {
    if (protocol.descriptor.topLevelDomains.length === 0) return protocol
    const mine = protocol.descriptor.topLevelDomains.map((domain) => createIntegrationResolver({ namespace: `.${domain}` as Namespace, entries: names.entries, asker: names.asker, ...route }))
    return defineProtocol(protocol.descriptor, { resolvers: [...protocol.resolvers, ...mine], sources: protocol.sources })
  })
}
