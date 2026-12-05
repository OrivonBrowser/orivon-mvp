// The loopback port ranges integrations have declared to listen on, as the claims a new declaration may not overlap: a range belongs to the origin whose declaration lists it, and a declaration of another
// origin that overlaps it is refused, except that an origin this build ships is held to the ranges of the build's own origins alone. The check an install makes before the person is asked, beside the one for gateways (./gateway-claims.ts). Declarations of one origin may share a range:
// they are the one package's pages, and a port a page declares is held for that origin alone (`../../broker/transport/own-loopback-ports.ts`).
import { integrationPrincipal, parsePrincipal } from '../../broker/policy/principal.js'
import type { Integration } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { declaredListens, listenRangesOf } from '../verifier/page-node.js'
import { listenDeclarationRefused } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

/** A range of ports some integration's declaration lists, the origin that offered it, and the integration's name. */
export interface ClaimedListen {
  readonly lo: number
  readonly hi: number
  readonly origin: string
  readonly by: string
}

/** The ranges one declaration, offered by `origin`, lists to listen on; none for a declaration that lists none. A pattern a listen grant could never carry holds nothing. */
export function listenClaimsOf (declaration: Integration, origin: string): readonly ClaimedListen[] {
  const principal = integrationPrincipal(origin, declaration.id)
  if (principal === null) return []
  return declaredListens([{ principal, declaration }]).map(({ lo, hi }) => ({ lo, hi, origin, by: declaration.name }))
}

/**
 * What the integrations this build ships declare to listen on, read from the declarations of the packets it carries: the origins those packets are added from, and the ranges they claim. A third party's declaration
 * is held to these ranges whether or not a shipped packet is added yet, and a declaration from an origin this build ships is never held to a range that a declaration from outside the build claims.
 */
export interface ShippedListens {
  readonly origins: ReadonlySet<string>
  readonly claims: readonly ClaimedListen[]
  /** How many packets with files could not be read when this was read, so their ranges are not among the claims, though their origins are among `origins`; absent when every one was read. A declaration from outside the build that lists a range its origin does not hold already is refused while this is set. */
  readonly unread?: number
}

/** What every integration the registry holds claims, the ones the browser ships and the installed ones alike, once each. */
export function installedListenClaims (entries: readonly IntegrationEntry[]): readonly ClaimedListen[] {
  const seen = new Set<string>()
  return entries.flatMap((entry) => {
    const parsed = entry.principal === undefined ? null : parsePrincipal(entry.principal)
    if (parsed?.kind !== 'integration' || entry.declaration === undefined || seen.has(entry.id)) return []
    seen.add(entry.id)
    return listenClaimsOf(entry.declaration, parsed.origin)
  })
}

/**
 * Why the first range of `declaration`, offered by `origin`, that may not be declared is refused, or undefined when each may be: none overlaps a range in `claimed` that another origin's declaration lists.
 * The declaration's ranges count as written, however wide, while a range already installed holds what `declaredListens` says it holds. What the same origin lists is no claim against it. The words name the first port both ranges hold and say that another integration installed here holds it: neither that integration's name nor the extent of its
 * range, so a refusal tells no more than the person's Integrations page already shows.
 */
export function listenRefusalOf (declaration: Integration, origin: string, claimed: readonly ClaimedListen[]): RunRefusal | undefined {
  if (integrationPrincipal(origin, declaration.id) === null) return undefined
  for (const { lo, hi } of listenRangesOf(declaration)) {
    const other = claimed.find((each) => each.origin !== origin && each.lo <= hi && lo <= each.hi)
    if (other !== undefined) return listenDeclarationRefused(declaration.name, `Its listener on port ${String(Math.max(lo, other.lo))}`, 'another integration installed here holds that port')
  }
  return undefined
}
