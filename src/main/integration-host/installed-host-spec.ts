// What it takes to start the host of an installed integration, read from the registry and the record of what the person
// accepted: the declared entry, the files it may read and the hash they must have. No Electron, so the rules run under plain vitest.
import { integrationPrincipal, parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { Integration } from '../../contracts/index.js'
import type { LoaderStorage } from '../../loader/index.js'
import { gluePathOf, outputFolderOf } from '../../integrations/component-files.js'
import { providesOf } from '../../integrations/dependency-graph.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import { BACKGROUND_GRANT_ID } from '../../standards/risk-table.js'
import { holdsEgress } from '../integrations/egress-grant.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { REACH_CLASS_BY_TYPE } from '../integrations/reach-tables.js'
import { COMPONENT_DOCUMENT_PATH, modulePathOf } from './component-handler.js'
import type { ComponentLaunch } from './component-launch.js'
import type { HostSpec } from './host-pool.js'

/** The names of the functions a code's module defines and the integration is to implement; empty when the browser has no such code. */
export type FunctionsOf = (code: string) => readonly string[]

/** What a component's host document runs: its glue, and the functions of each code it provides. Null when a code of the declaration has none. */
function componentLaunch (origin: string, modulePath: string, declaration: Integration, functionsOf: FunctionsOf): ComponentLaunch | null {
  const codes: Record<string, readonly string[]> = {}
  for (const code of providesOf(declaration)) {
    const names = functionsOf(code)
    if (names.length === 0) return null
    codes[code] = names
  }
  if (Object.keys(codes).length === 0) return null
  return { glue: `${origin}${gluePathOf(modulePath)}`, base: `${origin}${outputFolderOf(modulePath)}`, egress: REACH_CLASS_BY_TYPE[declaration.type] === 'egress', codes }
}

/**
 * The spec of the host `principal` runs in, or null when it has none: not an installed integration, every one of its rows is off,
 * it runs no page of its own, or the record holds no bundle hash. Read fresh at each start, never kept, so a host never runs from
 * what the registry held earlier.
 */
export function installedHostSpec (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, bundles: LoaderStorage, principal: Principal, functionsOf: FunctionsOf = () => []): HostSpec | null {
  const parsed = parsePrincipal(principal)
  if (parsed?.kind !== 'integration') return null
  const rows = integrations.entries().filter((entry) => !entry.builtIn && entry.principal === principal)
  const first = rows[0]
  const declaration = first?.declaration
  if (first === undefined || declaration === undefined || rows.every((row) => row.state === 'off')) return null
  if (integrationPrincipal(parsed.origin, parsed.declarationId) !== principal || first.origin !== parsed.origin || declaration.id !== parsed.declarationId) return null
  // A dashboard's page is shown in a tab of its own (src/main/dashboard/), never run hidden.
  if (first.type === 'dashboard') return null
  const hosting = effectiveHosting(declaration)
  if (hosting !== 'page' && hosting !== 'component') return null
  const grant = integrations.grants.get(principal)
  if (grant?.bundleHash === undefined) return null
  const egress = holdsEgress(integrations, principal)
  const common = {
    principal,
    origin: parsed.origin,
    declarationId: parsed.declarationId,
    kind: 'installed' as const,
    allowedInPrivate: rows.filter((row) => row.state !== 'off').every(allowedInPrivateWindows),
    background: declaration.background === true && grant.grants.some((item) => item.id === BACKGROUND_GRANT_ID && item.on),
    egress,
    tunnel: egress && first.type === 'tunnel' && hosting === 'page'
  }
  if (hosting === 'component') {
    if (declaration.module === undefined || declaration.hash === undefined) return null
    const modulePath = modulePathOf(parsed.origin, declaration.module)
    const launch = modulePath === null ? null : componentLaunch(parsed.origin, modulePath, declaration, functionsOf)
    if (launch === null) return null
    return { ...common, entryUrl: `${parsed.origin}${COMPONENT_DOCUMENT_PATH}`, source: { storage: bundles, bundleHash: grant.bundleHash, component: { module: declaration.module, hash: declaration.hash } }, component: launch }
  }
  if (declaration.entry === undefined) return null
  const path = entryCanonicalPath(parsed.origin, declaration.entry)
  if (path === null) return null
  return { ...common, entryUrl: `${parsed.origin}${path}`, source: { storage: bundles, bundleHash: grant.bundleHash } }
}
