// What it takes to start the host of an installed integration, read from the registry and the record of what the person
// accepted: the declared entry, the files it may read and the hash they must have. No Electron, so the rules run under plain vitest.
import { integrationPrincipal, parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { Integration, NetworkNodeIntegration } from '../../contracts/index.js'
import type { LoaderStorage } from '../../loader/index.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import { providesOf } from '../../integrations/dependency-graph.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import { BACKGROUND_GRANT_ID } from '../../standards/risk-table.js'
import { holdsEgress } from '../integrations/egress-grant.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { HostSpec } from './host-pool.js'

/** What the registry holds that a host needs to name the functions of a code. */
export type ProvidesRegistry = Pick<StandardRegistryView, 'groupsFor' | 'functionsFor' | 'isCoreAnswered'>

/**
 * Each code the declaration provides with the functions the official module defines for its groups, less the groups the browser answers
 * itself. Without a registry, nothing: a host whose page may provide nothing fails closed.
 */
export function hostProvides (declaration: Integration, registry: ProvidesRegistry | undefined): Readonly<Record<string, readonly string[]>> {
  if (registry === undefined) return {}
  const named: Record<string, readonly string[]> = {}
  for (const code of providesOf(declaration)) {
    named[code] = registry.functionsFor(code, registry.groupsFor(code).filter((group) => !registry.isCoreAnswered(code, group)))
  }
  return named
}

/**
 * The spec of the host `principal` runs in, or null when it has none: not an installed integration, every one of its rows is off,
 * it runs no page of its own, or the record holds no bundle hash. Read fresh at each start, never kept, so a host never runs from
 * what the registry held earlier.
 */
export function installedHostSpec (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, bundles: LoaderStorage, principal: Principal, registry?: ProvidesRegistry): HostSpec | null {
  const parsed = parsePrincipal(principal)
  if (parsed?.kind !== 'integration') return null
  const rows = integrations.entries().filter((entry) => !entry.builtIn && entry.principal === principal)
  const first = rows[0]
  const declaration = first?.declaration
  if (first === undefined || declaration === undefined || rows.every((row) => row.state === 'off')) return null
  if (integrationPrincipal(parsed.origin, parsed.declarationId) !== principal || first.origin !== parsed.origin || declaration.id !== parsed.declarationId) return null
  if (effectiveHosting(declaration) !== 'page' || declaration.entry === undefined) return null
  const grant = integrations.grants.get(principal)
  if (grant?.bundleHash === undefined) return null
  const path = entryCanonicalPath(parsed.origin, declaration.entry)
  if (path === null) return null
  return {
    principal,
    origin: parsed.origin,
    declarationId: parsed.declarationId,
    kind: 'installed',
    allowedInPrivate: rows.filter((row) => row.state !== 'off').every(allowedInPrivateWindows),
    background: declaration.background === true && grant.grants.some((item) => item.id === BACKGROUND_GRANT_ID && item.on),
    egress: holdsEgress(integrations, principal),
    provides: hostProvides(declaration, registry),
    entryUrl: `${parsed.origin}${path}`,
    source: { storage: bundles, bundleHash: grant.bundleHash }
  }
}

/**
 * The spec of the host an install starts to test a page node before anything of the node is written: the declaration as the site
 * offers it, over the bundle just pinned. It has no network and no reach of its own, and it is not the host a later start of the
 * installed node makes. Null when the origin or the declaration cannot name a host, or the node names no page.
 */
export function checkedHostSpec (origin: string, declaration: NetworkNodeIntegration, bundles: LoaderStorage, bundleHash: string, registry?: ProvidesRegistry): HostSpec | null {
  const principal = integrationPrincipal(origin, declaration.id)
  if (principal === null || declaration.entry === undefined) return null
  const path = entryCanonicalPath(origin, declaration.entry)
  if (path === null) return null
  return {
    principal,
    origin,
    declarationId: declaration.id,
    kind: 'install-check',
    allowedInPrivate: false,
    background: false,
    egress: false,
    provides: hostProvides(declaration, registry),
    entryUrl: `${origin}${path}`,
    source: { storage: bundles, bundleHash }
  }
}
