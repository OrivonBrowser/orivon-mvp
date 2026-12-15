// The gateways name resolvers have declared, as the claims a new declaration may not overlap: one integration answers for a host, and the
// browser's own rows list theirs. The check an install makes before the person is asked, beside the one for contracts (./name-call-claims.ts).
import { parse } from 'tldts'
import type { Integration, NameGateway } from '../../contracts/index.js'
import { OTHER_NAMES_KEY } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { gatewayWhy } from './gateway-words.js'
import type { GatewayRefusal } from './gateway-words.js'
import { gatewayDeclarationRefused } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

/** A host some integration lists, and who: the integration's name, or `the browser` for a row it ships. */
export interface ClaimedGateway {
  readonly host: string
  readonly by: string
}

/** A top-level domain (a namespace, `.eth`) some name resolver serves, and who: the integration's name, or `the browser` for a row it ships. */
export interface ClaimedNamespace {
  readonly namespace: string
  readonly by: string
}

/** The browser's own claimant. */
const THE_BROWSER = 'the browser'

/** The gateways one declaration lists; none for a declaration that lists none. */
export function gatewaysOf (declaration: Integration): readonly NameGateway[] {
  return declaration.type === 'name-resolution' ? declaration.gateways ?? [] : []
}

/** The hosts one declaration lists, each claimed by the integration's name. */
export function gatewayClaimsOf (declaration: Integration): readonly ClaimedGateway[] {
  return gatewaysOf(declaration).map((gateway) => ({ host: gateway.host, by: declaration.name }))
}

/**
 * What the rows the browser ships list and what the installed integrations claim, once each. An integration whose id is in `replaced` is left out: a declaration
 * that is being installed or updated stands in place of the one the registry holds, and answers for its own claims.
 */
export function installedGatewayClaims (entries: readonly IntegrationEntry[], replaced: ReadonlySet<string>): readonly ClaimedGateway[] {
  const seen = new Set<string>()
  return entries.flatMap((entry) => {
    if (entry.builtIn) return (entry.gateways ?? []).map((gateway) => ({ host: gateway.host, by: THE_BROWSER }))
    if (entry.declaration === undefined || replaced.has(entry.id) || seen.has(entry.id)) return []
    seen.add(entry.id)
    return gatewayClaimsOf(entry.declaration)
  })
}

/** The top-level domains one declaration serves as a name resolver, each claimed by the integration's name; `*` (every domain no other group claims) names none. */
export function namespaceClaimsOf (declaration: Integration): readonly ClaimedNamespace[] {
  return declaration.type === 'name-resolution' ? declaration.namespaces.filter((namespace) => namespace !== OTHER_NAMES_KEY).map((namespace) => ({ namespace, by: declaration.name })) : []
}

/**
 * The top-level domains the rows the browser ships and the installed name resolvers serve, once each; the engine's row serves none by name. An integration whose id is in
 * `replaced` is left out, as in `installedGatewayClaims`.
 */
export function installedNamespaceClaims (entries: readonly IntegrationEntry[], replaced: ReadonlySet<string>): readonly ClaimedNamespace[] {
  const seen = new Set<string>()
  return entries.flatMap((entry) => {
    if (entry.type !== 'name-resolution' || entry.engine === true || entry.key === OTHER_NAMES_KEY) return []
    if (entry.builtIn) return [{ namespace: entry.key, by: THE_BROWSER }]
    if (entry.declaration === undefined || replaced.has(entry.id) || seen.has(entry.id)) return []
    seen.add(entry.id)
    return namespaceClaimsOf(entry.declaration)
  })
}

/** Whether `host` is itself a public suffix, ICANN's or a private one (`github.io`): a site under it belongs to someone else. */
const isPublicSuffix = (host: string): boolean => parse(host, { allowPrivateDomains: true }).publicSuffix === host

/** How `host` overlaps `claimed`: equal to it, under it or over it; undefined when it does not. */
function overlap (host: string, claimed: string): 'equal' | 'under' | 'over' | undefined {
  if (host === claimed) return 'equal'
  if (host.endsWith(`.${claimed}`)) return 'under'
  if (claimed.endsWith(`.${host}`)) return 'over'
  return undefined
}

/** Why `host` may not be declared beside the hosts in `claimed`: it is equal to, under or over one of them. Undefined when it may. */
export function overlapRefusal (host: string, claimed: readonly ClaimedGateway[]): GatewayRefusal | undefined {
  for (const other of claimed) {
    const kind = overlap(host, other.host)
    if (kind !== undefined) return { kind, by: other.by }
  }
  return undefined
}

/** Why a link `host` may not be listed beside the top-level domains in `served`: it is under one a name resolver serves, so a link to it would open as a name here. Undefined when it may. */
export function namespaceRefusal (host: string, served: readonly ClaimedNamespace[]): GatewayRefusal | undefined {
  const found = served.find((claim) => host.endsWith(claim.namespace))
  return found === undefined ? undefined : { kind: 'namespace', namespace: found.namespace, by: found.by }
}

/** Why a name resolver's gateway `host` may not be declared beside the hosts in `claimed`: it is a public suffix, or overlaps one of them. Undefined when it may. */
export function hostRefusal (host: string, claimed: readonly ClaimedGateway[]): GatewayRefusal | undefined {
  return isPublicSuffix(host) ? { kind: 'public-suffix' } : overlapRefusal(host, claimed)
}

/** Why the first gateway of `declaration` that may not be declared is refused, or undefined when each may be: none is a public suffix, and none overlaps a host in `claimed`. */
export function gatewayRefusalOf (declaration: Integration, claimed: readonly ClaimedGateway[]): RunRefusal | undefined {
  for (const { host } of gatewaysOf(declaration)) {
    const found = hostRefusal(host, claimed)
    if (found !== undefined) return gatewayDeclarationRefused(declaration.name, `Its gateway ${host}`, gatewayWhy(found))
  }
  return undefined
}
