// What it takes to start the host of an installed integration, read from the registry and the record of what the person
// accepted: the declared entry, the files it may read and the hash they must have. No Electron, so the rules run under plain vitest.
import { TEST_HOST_MARK, integrationPrincipal, parsePrincipal, testPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { Integration } from '../../contracts/index.js'
import type { LoaderStorage } from '../../loader/index.js'
import { gluePathOf, outputFolderOf } from '../../integrations/component-files.js'
import { hostCodesOf } from '../../integrations/dependency-graph.js'
import { declaredIdOf, libraryRefOf } from '../../integrations/library-ref.js'
import { idleMsFor } from '../../integrations/lifetime.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { STOP_WORDS } from '../../integrations/publisher.js'
import { allowedInPrivateWindows, runsHost } from '../../integrations/registry-model.js'
import { BACKGROUND_GRANT_ID } from '../../standards/risk-table.js'
import { hostHasNet } from '../integrations/declared-sockets.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { PageIntegration } from '../integrations/node-hosting.js'
import { declaresSocketKind } from '../integrations/declared-sockets.js'
import { COMPONENT_DOCUMENT_PATH, modulePathOf } from './component-handler.js'
import type { ComponentSource, LibrarySource } from './component-handler.js'
import type { ComponentLaunch } from './component-launch.js'
import { hostOfferOf, hostReportOf, hostValuesOf } from './host-offer-hook.js'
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
 * Each code the declaration provides with the functions the module defines for the groups its page answers. A code the browser
 * knows no function of is left out, so a host whose page may provide nothing fails closed. `codes` are the ones the host answers when they are
 * not the ones `hostCodesOf` names: a Crypto a site runs for itself answers the coin it defines to that site, where an installed one answers the wallet.
 */
export function hostProvides (declaration: Integration, functionsOf: FunctionsOf, codes: readonly string[] = hostCodesOf(declaration)): Readonly<Record<string, readonly string[]>> {
  const named: Record<string, readonly string[]> = {}
  for (const code of codes) {
    const names = functionsOf(code)
    if (names.length > 0) named[code] = names
  }
  return named
}

/** What a site's libraries give a component of that site: what its document links, and what the host's handler serves it. */
export interface LibraryLinks {
  readonly launch: Readonly<Record<string, { glue: string, base: string }>>
  readonly sources: readonly LibrarySource[]
}

const NO_LIBRARIES: LibraryLinks = { launch: {}, sources: [] }

/** The libraries among `declarations`, by the id each is declared under. The first of an id keeps it. */
export function libraryLinks (origin: string, declarations: readonly Integration[]): LibraryLinks {
  const launch: Record<string, { glue: string, base: string }> = {}
  const sources: LibrarySource[] = []
  for (const declaration of declarations) {
    if (declaration.type !== 'library') continue
    const ref = libraryRefOf(declaration)
    const modulePath = modulePathOf(origin, declaration.module)
    if (ref === null || modulePath === null || Object.hasOwn(launch, declaredIdOf(ref))) continue
    launch[declaredIdOf(ref)] = { glue: `${origin}${gluePathOf(modulePath)}`, base: `${origin}${outputFolderOf(modulePath)}` }
    sources.push({ declared: declaredIdOf(ref), module: declaration.module, hash: declaration.hash })
  }
  return { launch, sources }
}

/** The libraries `origin` has added and not switched off: what a component of the same site may link. */
export const addedLibraries = (integrations: Pick<IntegrationsService, 'entries'>, origin: string): Integration[] =>
  integrations.entries().flatMap((entry) => entry.builtIn || entry.origin !== origin || entry.state === 'off' || entry.declaration?.type !== 'library' ? [] : [entry.declaration])

/**
 * What a component's host document runs: its glue, and the functions of each code it provides. Null when a code of the declaration has
 * none. `egress` is whether the host is for a type that reaches the network, which an install's test host of a component never is (a page under test is given it when its declaration declares a socket
 * kind, and its net is then one that refuses every open: `install-check-net.ts`, and the bridge asks `hostMayOpen` of each); `background` is whether the person's Background execution switch is on, which an install's test host never has.
 */
function componentLaunch (origin: string, modulePath: string, declaration: Integration, functionsOf: FunctionsOf, egress: boolean, background: boolean, libraries: LibraryLinks['launch']): ComponentLaunch | null {
  const codes: Record<string, readonly string[]> = {}
  for (const code of hostCodesOf(declaration)) {
    const names = functionsOf(code)
    if (names.length === 0) return null
    codes[code] = names
  }
  if (Object.keys(codes).length === 0) return null
  return { glue: `${origin}${gluePathOf(modulePath)}`, base: `${origin}${outputFolderOf(modulePath)}`, egress, background, ...(Object.keys(libraries).length === 0 ? {} : { libraries }), codes }
}

/** The document, the module to check and the launch of a component's host, or null when the declaration names no module this origin can serve or a code it provides has no function. */
function componentHost (origin: string, declaration: Integration, functionsOf: FunctionsOf, egress: boolean, background: boolean, libraries: LibraryLinks): { readonly entryUrl: string, readonly component: ComponentLaunch, readonly module: ComponentSource } | null {
  if (declaration.module === undefined || declaration.hash === undefined) return null
  const modulePath = modulePathOf(origin, declaration.module)
  const component = modulePath === null ? null : componentLaunch(origin, modulePath, declaration, functionsOf, egress, background, libraries.launch)
  return component === null ? null : { entryUrl: `${origin}${COMPONENT_DOCUMENT_PATH}`, component, module: { module: declaration.module, hash: declaration.hash, ...(libraries.sources.length === 0 ? {} : { libraries: libraries.sources }) } }
}

/** Whether a row of `principal` and its record of what was accepted hold different declarations: the files the record pins were made for its declaration, so a host over the pair would run another one. */
function rowsSplitFromRecord (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, principal: Principal): boolean {
  const grant = integrations.grants.get(principal)
  return grant !== undefined && integrations.entries().some((row) => !row.builtIn && row.principal === principal && row.declarationHash !== grant.declarationHash)
}

/** Why a start that read no spec for `principal` read none, when its row and its record hold different declarations: the words name no principal and no site, since a private session's line says them. */
export function whyHostsSplit (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, principal: Principal): string | undefined {
  return rowsSplitFromRecord(integrations, principal) ? 'its row and its record of what was accepted hold different declarations, so it stays off until it is removed and added again' : undefined
}

/** What `installedHostSpec` is told of a row and a record that hold different declarations: one line for each principal for the run, however often its spec is read. */
export function sayHostsSplitOnce (say: (message: string) => void): (principal: Principal) => void {
  const told = new Set<Principal>()
  return (principal) => {
    if (told.has(principal)) return
    told.add(principal)
    say(`[integration-host] ${principal} does not start: its row and its record of what was accepted hold different declarations`)
  }
}

/** What a read of the registry and the record came to: the spec a host starts from, or the words for the check that gave none. */
export type HostSpecRead = { readonly spec: HostSpec } | { readonly none: string }

const none = (why: string): HostSpecRead => ({ none: why })

/**
 * The spec of the host `principal` runs in, or the reason it has none: not an installed integration, no row of it lets it run
 * (`runsHost`, which takes the switch for AI agents), it runs no page of its own, the record holds no bundle hash, or a row and the record hold different declarations (`mixed` is told which principal,
 * so a part that reads this often can say it once). Read fresh at each start, never kept, so a host never runs from what the registry held earlier.
 */
export function readInstalledHostSpec (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, bundles: LoaderStorage, principal: Principal, functionsOf: FunctionsOf, agentsOn: boolean, mixed: (principal: Principal) => void = () => {}): HostSpecRead {
  const parsed = parsePrincipal(principal)
  if (parsed?.kind !== 'integration') return none('the address is not an installed integration\'s')
  const rows = integrations.entries().filter((entry) => !entry.builtIn && entry.principal === principal)
  const first = rows[0]
  const declaration = first?.declaration
  if (first === undefined) return none('no installed row of the registry holds this address')
  if (declaration === undefined) return none('its row holds no declaration')
  if (rows.every((row) => !runsHost(row, agentsOn))) {
    const stop = integrations.grants.get(principal)?.stopped
    if (stop !== undefined) return none(`its rows are off while it waits for the person to accept who publishes it (${STOP_WORDS[stop.reason]})`)
    return none(`no row of it lets a host run (${rows.map((row) => `${row.type} ${row.state}`).join(', ')}${agentsOn ? '' : '; AI agents are switched off'})`)
  }
  if (integrationPrincipal(parsed.origin, parsed.declarationId) !== principal || first.origin !== parsed.origin || declaration.id !== parsed.declarationId) return none('its row names another origin or declaration than its address does')
  // A dashboard's page is shown in a tab of its own (src/main/newtab/), never run hidden.
  if (first.type === 'dashboard') return none('a dashboard runs no host')
  const hosting = effectiveHosting(declaration)
  if (hosting !== 'page' && hosting !== 'worker' && hosting !== 'component') return none(`its declaration is hosted as ${hosting ?? 'nothing'}, which runs no page`)
  const grant = integrations.grants.get(principal)
  if (grant === undefined) return none('the record of what was accepted holds none for it')
  if (grant.bundleHash === undefined) return none('the record holds no bundle hash, so nothing was pinned to serve')
  // The files the record pins were made for its declaration: a row that holds another one (an update taken back that left the rows or the records as it wrote them) would run that declaration over them.
  // The same test as `gateways-in-force.ts` makes of a record before it takes the grant on, so no write of the record or start after a stop can run the pair.
  const split = whyHostsSplit(integrations, principal)
  if (split !== undefined) {
    mixed(principal)
    return none(split)
  }
  const egress = hostHasNet(integrations, principal)
  const common = {
    principal,
    origin: parsed.origin,
    declarationId: parsed.declarationId,
    kind: 'installed' as const,
    allowedInPrivate: rows.filter((row) => runsHost(row, agentsOn)).every(allowedInPrivateWindows),
    background: declaration.background === true && grant.grants.some((item) => item.id === BACKGROUND_GRANT_ID && item.on),
    egress,
    idleMs: idleMsFor(declaration),
    tunnel: egress && first.type === 'tunnel' && hosting === 'page',
    ...(declaration.type === 'tunnel' && declaration.kinds.includes('udp') ? { tunnelDatagrams: true as const } : {}),
    ...(first.type === 'ai-agent' ? { agent: true as const } : {}),
    ...(declaration.capabilities?.native !== undefined && hosting === 'page' ? { native: true as const } : {})
  }
  if (hosting === 'component') {
    const host = componentHost(parsed.origin, declaration, functionsOf, declaresSocketKind(declaration), common.background, libraryLinks(parsed.origin, addedLibraries(integrations, parsed.origin)))
    if (host === null) return none('its component names no module this origin can serve, or provides a code the browser knows no function of')
    return { spec: { ...common, entryUrl: host.entryUrl, source: { storage: bundles, bundleHash: grant.bundleHash, component: host.module }, component: host.component } }
  }
  if (declaration.entry === undefined) return none('its declaration names no entry page')
  const path = entryCanonicalPath(parsed.origin, declaration.entry)
  if (path === null) return none('its entry page is not an address of its origin')
  const offer = hostOfferOf(principal)
  const values = hostValuesOf(principal)
  const report = hostReportOf(principal)
  return { spec: { ...common, ...(hosting === 'worker' ? { worker: { script: path, type: declaration.type } } : {}), provides: hostProvides(declaration, functionsOf), entryUrl: `${parsed.origin}${path}`, source: { storage: bundles, bundleHash: grant.bundleHash, ...(offer === undefined ? {} : { offer }), ...(values === undefined ? {} : { values }), ...(report === undefined ? {} : { report }) } } }
}

/** The spec of the host `principal` runs in, or null when it has none (`readInstalledHostSpec` says why). */
export function installedHostSpec (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, bundles: LoaderStorage, principal: Principal, functionsOf: FunctionsOf, agentsOn: boolean, mixed: (principal: Principal) => void = () => {}): HostSpec | null {
  const read = readInstalledHostSpec(integrations, bundles, principal, functionsOf, agentsOn, mixed)
  return 'spec' in read ? read.spec : null
}

/**
 * The spec of the host an install or an update starts to test a network node or a data source before anything of it is written, always under the test principal: the declaration as
 * the site offers it, over the bundle just pinned. A page runs from its declared entry and a component from the host's own document.
 * A page is given `net` when its declaration declares a socket kind, as the host of the installed integration is, so a page that holds the network to run starts; the net it is answered by refuses
 * every socket it opens and every question it asks the network (`netForHost`), whatever the broker holds for its principal, and the net bridge refuses each open again while no row of it is on (`hostMayOpen`). It has no reach of its own.
 * A component's Worker may name sockets in its glue, and every one it opens is refused. It is not the host a later start of the installed integration makes.
 * Null when the origin or the declaration cannot name a host, it names no page, or the module of a component is not one this origin
 * can serve or provides a code the browser knows no function of.
 */
export function checkedHostSpec (origin: string, declaration: PageIntegration, bundles: LoaderStorage, bundleHash: string, functionsOf: FunctionsOf = () => [], libraries: LibraryLinks = NO_LIBRARIES): HostSpec | null {
  // Every check of an install or an update runs as a principal no declared id can equal (`testPrincipal`), in a session named by the declaration's id and the mark of it, so it shares nothing with the installed integration of that id or of any other, nor with the site's own copy of it. There is no way to ask for the installed one: the host of an installed integration is `installedHostSpec`'s.
  const declarationId = `${declaration.id}${TEST_HOST_MARK}`
  const principal = testPrincipal(origin, declaration.id)
  if (principal === null) return null
  const common = {
    principal,
    origin,
    declarationId,
    kind: 'install-check' as const,
    allowedInPrivate: false,
    background: false,
    tunnel: false
  }
  if (effectiveHosting(declaration) === 'component') {
    const host = componentHost(origin, declaration, functionsOf, false, false, libraries)
    return host === null ? null : { ...common, egress: false, entryUrl: host.entryUrl, source: { storage: bundles, bundleHash, component: host.module }, component: { ...host.component, offline: true } }
  }
  if (declaration.entry === undefined) return null
  const path = entryCanonicalPath(origin, declaration.entry)
  if (path === null) return null
  return { ...common, ...(effectiveHosting(declaration) === 'worker' ? { worker: { script: path, type: declaration.type } } : {}), egress: declaresSocketKind(declaration), provides: hostProvides(declaration, functionsOf), entryUrl: `${origin}${path}`, source: { storage: bundles, bundleHash } }
}
