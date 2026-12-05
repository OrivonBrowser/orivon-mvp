// The ports an integration's declaration says its page listens on, as the claims a new declaration may not overlap: a port belongs to the
// integration that declared it first, because `orivon.net` holds it for that integration alone and ends any other listener on it. The check an install,
// an update and an unpacked load make before the person is asked, beside the one for gateways (./gateway-claims.ts).
import type { Principal } from '../../broker/policy/principal.js'
import type { Integration } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { declaredListens } from '../verifier/page-node.js'
import type { DeclaredListen } from '../verifier/page-node.js'
import { listenDeclarationRefused } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

/** What a declaration needs of the checks: who it is, and what it says. */
export interface ListenDeclarer {
  readonly principal: Principal | null
  readonly declaration: Integration
}

/** The ranges the installed rows hold, once each, except the rows of a principal in `replaced`: a declaration being installed or updated answers for its own ports. */
export function installedListenClaims (entries: readonly IntegrationEntry[], replaced: ReadonlySet<Principal>): readonly DeclaredListen[] {
  return declaredListens(entries.filter((entry) => entry.principal === undefined || !replaced.has(entry.principal)))
}

/** The ranges one declaration holds from the moment it is installed; none for one that names no principal or lists no listener. */
export function listenClaimsOf (item: ListenDeclarer): readonly DeclaredListen[] {
  return item.principal === null ? [] : declaredListens([{ principal: item.principal, declaration: item.declaration }])
}

/**
 * Why the first range of `item` that another principal holds in `claimed` is refused, or undefined when none is. The words name the first port both ranges hold and
 * say that another integration installed here holds it: neither that integration's name nor the extent of its range, so a refusal tells no more than the
 * person's Integrations page already shows.
 */
export function listenRefusalOf (item: ListenDeclarer, claimed: readonly DeclaredListen[]): RunRefusal | undefined {
  for (const own of listenClaimsOf(item)) {
    const other = claimed.find((range) => range.principal !== own.principal && range.lo <= own.hi && own.lo <= range.hi)
    if (other !== undefined) return listenDeclarationRefused(item.declaration.name, `Its listener on port ${String(Math.max(own.lo, other.lo))}`, 'another integration installed here holds that port')
  }
  return undefined
}
