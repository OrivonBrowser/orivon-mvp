// What it takes to start the host of an installed integration, read from the registry and the record of what the person
// accepted: the declared entry, the files it may read and the hash they must have. No Electron, so the rules run under plain vitest.
import { integrationPrincipal, parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { Integration } from '../../contracts/index.js'
import type { LoaderStorage } from '../../loader/index.js'
import { gluePathOf, outputFolderOf } from '../../integrations/component-files.js'
import { providesOf } from '../../integrations/dependency-graph.js'
import { declaredIdOf, libraryRefOf } from '../../libraries/library-ref.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import { BACKGROUND_GRANT_ID } from '../../standards/risk-table.js'
import { holdsEgress } from '../integrations/egress-grant.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { PageIntegration } from '../integrations/node-hosting.js'
import { REACH_CLASS_BY_TYPE } from '../integrations/reach-tables.js'
import { COMPONENT_DOCUMENT_PATH, modulePathOf } from './component-handler.js'
import type { LibrarySource } from './component-handler.js'
import type { ComponentLaunch } from './component-launch.js'
import type { HostSpec } from './host-pool.js'

/** The names of the functions a code's module defines and the integration is to implement; empty when the browser has no such code. */
export type FunctionsOf = (code: string) => readonly string[]

/** What the registry holds that a host needs to name the functions of a code. */
export type ProvidesRegistry = Pick<StandardRegistryView, 'groupsFor' | 'functionsFor' | 'isCoreAnswered'>

/** The functions of the groups of a code the integration answers: the groups the browser answers itself are left out. */
export function functionsAnsweredBy (registry: ProvidesRegistry): FunctionsOf {
  return (code) => registry.functionsFor(code, registry.groupsFor(code).filter((group) => !registry.isCoreAnswered(code, group)))
}

/**
 * Each code the declaration provides with the functions the official module defines for the groups its page answers. A code the browser
 * knows no function of is left out, so a host whose page may provide nothing fails closed.
 */
export function hostProvides (declaration: Integration, functionsOf: FunctionsOf): Readonly<Record<string, readonly string[]>> {
  const named: Record<string, readonly string[]> = {}
  for (const code of providesOf(declaration)) {
    const names = functionsOf(code)
    if (names.length > 0) named[code] = names
  }
  return named
}

/** The libraries `origin` has added, by the id each is declared under: what a component of the same site may link. The first row of an id keeps it. */
function libraryLinks (integrations: Pick<IntegrationsService, 'entries'>, origin: string): { readonly launch: Record<string, { glue: string, base: string }>, readonly sources: LibrarySource[] } {
  const launch: Record<string, { glue: string, base: string }> = {}
  const sources: LibrarySource[] = []
  for (const entry of integrations.entries()) {
    const declaration = entry.declaration
    if (entry.builtIn || entry.origin !== origin || entry.state === 'off' || declaration?.type !== 'library') continue
    const ref = libraryRefOf(declaration)
    const modulePath = modulePathOf(origin, declaration.module)
    if (ref === null || modulePath === null || Object.hasOwn(launch, declaredIdOf(ref))) continue
    launch[declaredIdOf(ref)] = { glue: `${origin}${gluePathOf(modulePath)}`, base: `${origin}${outputFolderOf(modulePath)}` }
    sources.push({ declared: declaredIdOf(ref), module: declaration.module, hash: declaration.hash })
  }
  return { launch, sources }
}

/** What a component's host document runs: its glue, and the functions of each code it provides. Null when a code of the declaration has none. */
function componentLaunch (origin: string, modulePath: string, declaration: Integration, background: boolean, functionsOf: FunctionsOf, libraries: Readonly<Record<string, { glue: string, base: string }>>): ComponentLaunch | null {
  const codes: Record<string, readonly string[]> = {}
  for (const code of providesOf(declaration)) {
    const names = functionsOf(code)
    if (names.length === 0) return null
    codes[code] = names
  }
  if (Object.keys(codes).length === 0) return null
  return { glue: `${origin}${gluePathOf(modulePath)}`, base: `${origin}${outputFolderOf(modulePath)}`, egress: REACH_CLASS_BY_TYPE[declaration.type] === 'egress', background, ...(Object.keys(libraries).length === 0 ? {} : { libraries }), codes }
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
    const libraries = libraryLinks(integrations, parsed.origin)
    const launch = modulePath === null ? null : componentLaunch(parsed.origin, modulePath, declaration, common.background, functionsOf, libraries.launch)
    if (launch === null) return null
    const component = { module: declaration.module, hash: declaration.hash, ...(libraries.sources.length === 0 ? {} : { libraries: libraries.sources }) }
    return { ...common, entryUrl: `${parsed.origin}${COMPONENT_DOCUMENT_PATH}`, source: { storage: bundles, bundleHash: grant.bundleHash, component }, component: launch }
  }
  if (declaration.entry === undefined) return null
  const path = entryCanonicalPath(parsed.origin, declaration.entry)
  if (path === null) return null
  return { ...common, provides: hostProvides(declaration, functionsOf), entryUrl: `${parsed.origin}${path}`, source: { storage: bundles, bundleHash: grant.bundleHash } }
}

/**
 * The spec of the host an install starts to test a page (a node, or a data source) before anything of it is written: the declaration
 * as the site offers it, over the bundle just pinned. It has no network and no reach of its own, and it is not the host a later start
 * of the installed integration makes. Null when the origin or the declaration cannot name a host, or it names no page.
 */
export function checkedHostSpec (origin: string, declaration: PageIntegration, bundles: LoaderStorage, bundleHash: string, functionsOf: FunctionsOf = () => []): HostSpec | null {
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
    tunnel: false,
    provides: hostProvides(declaration, functionsOf),
    entryUrl: `${origin}${path}`,
    source: { storage: bundles, bundleHash }
  }
}
