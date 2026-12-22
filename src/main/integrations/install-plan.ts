// What installing the integrations a site offers would do, and what refuses it. The plan reads the declarations
// through the loader at the root the site's name leads to now, never from a page, and writes nothing.
import type { Integration, IntegrationHosting, IntegrationType, ProtocolIntegration } from '../../contracts/index.js'
import { isPersistableOrigin, originFromUrl } from '../../broker/policy/origin.js'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { ContentAddress } from '../../broker/policy/pin.js'
import { gluePathOf } from '../../integrations/component-files.js'
import { claimedSchemes } from '../../integrations/claimed-schemes.js'
import { rowKeysOf } from '../../integrations/registry-model.js'
import { declaredRowsOf } from '../../integrations/load-rows.js'
import { OTHER_NAMES_KEY } from '../../integrations/registry-model.js'
import { isReservedNamespace, isReservedScheme } from '../../integrations/reserved.js'
import { isReservedOrigin } from '../../integrations/reserved-origin.js'
import { isUnpackedOrigin } from '../../integrations/unpacked-origin.js'
import { subjectOfDeclaration, subjectOfEntry } from '../../integrations/revocations.js'
import type { RevocationSubject } from '../../integrations/revocations.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { NewInstalled } from '../../integrations/registry-edit.js'
import type { FirstManifestApp, Loader } from '../../loader/index.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { declarationHashOf, effectiveHosting } from '../../loader/manifest/integrations.js'
import { SCHEME } from '../../protocols/protocol.js'
import { hasReservedSchemePrefix } from '../../protocols/reserved-names.js'
import { PAGE_SOURCE_RECORD_TYPES } from '../../protocols/verifier-host/protocol.js'
import { installedNamesDescriptor } from '../../protocols/installed-names.js'
import { MAX_PROTOCOL_SCHEMES } from '../../standards/risk-table.js'
import { readerChecks } from '../../standards/record-reading.js'
import type { SofteningAnswer, SofteningLookup } from '../consent/score-softening.js'
import { accountRefusals } from './account-checks.js'
import { blockedWords } from './blocked-lists.js'
import { onTheFlyWalletRefusals, walletCodeRefusals } from './wallet-code-checks.js'
import { governanceRefusals, redefinitionRefusals } from './code-governance.js'
import { cycleRefusal, registryIdOf } from './cycle-check.js'
import { serverUnread } from './unread-server.js'
import { readsAsTheBrowser } from '../../protocols/resolution/records.js'
import { agentPanelOutside, libraryNeedsKeptSite, listUnreadable, noAgentPanel, noDashboardPage, noIntegrations, noPage, notRunnable, pageHostedContentRecords, serverNotRead, onlyDatagrams, privateWindow, reservedNamespace, revoked, unknownIntegration, unreadable, unroutableNamespace, unsafeOrigin, heldEntryRefusal, tooManyRows, badScheme, reservedScheme, reservedLinkScheme, claimedScheme, tooManySchemes, namedAsBrowser, programNotForAModel } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import type { IntegrationsService } from './integrations-service.js'
import type { PackageNames } from './package-names.js'
import { packageOf } from './package-plan.js'
import type { PlanPackage } from './package-plan.js'
import { withoutOrigin } from './package-replace.js'
import { paymentRefusals } from './payment-checks.js'
import { judgeUses } from './left-off-uses.js'
import type { JudgedUses, LeftOffUse } from './left-off-uses.js'
import { grantsOf } from './planned-grants.js'
import type { PlannedGrant } from './planned-grants.js'
import { plannedUses } from './planned-uses.js'
import type { PlannedUse, StandardsRead } from './planned-uses.js'
import { installReachRefusals } from './reach-checks.js'
import type { ReachView } from './reach-checks.js'

export type { Refusal, RefusalCode } from './install-refusals.js'
export type { LeftOffUse } from './left-off-uses.js'
export type { PlannedGroup, PlannedUse, StandardsRead } from './planned-uses.js'
export type { PlanPackage } from './package-plan.js'
export { ACCOUNT_DETAIL, CRYPTO_WORDS, grantsOf } from './planned-grants.js'
export type { PlannedGrant } from './planned-grants.js'

/**
 * The hostings this build can run, by type; `none` is a type that runs as an extension. A declaration of a type or a
 * hosting not listed is refused until the build can run it, however sound it is.
 */
const RUNNABLE: Readonly<Partial<Record<IntegrationType, readonly (IntegrationHosting | 'none')[]>>> = {
  library: ['component'],
  'data-gathering': ['page'],
  'name-resolution': ['page', 'component'],
  'network-node': ['page', 'component'],
  'web3-score': ['data'],
  extension: ['none'],
  catalogue: ['data'],
  search: ['data'],
  standard: ['data'],
  tunnel: ['page'],
  dashboard: ['page'],
  account: ['page'],
  crypto: ['page'],
  'address-list': ['page'],
  payment: ['page'],
  'ai-agent': ['page'],
  'link-scheme': ['page'],
  protocol: ['page', 'component']
}

/** What the site's declarations are checked against. */
export interface DeclarationContext {
  /** The site that offers it: the canonical origin its name leads to. */
  readonly origin: string
  /** The registry's rows now. */
  readonly entries: readonly IntegrationEntry[]
  readonly standards: StandardsRead
  /** The other declarations installed in the same step, which count beside the registry's rows. */
  readonly alongside?: readonly Integration[]
  /** Leaves out the checks that this build can run the declaration's hosting, and a Crypto's or an Address list's coins. Only a test build's install seam sets it. */
  readonly skipRunnableGate?: boolean
  /** The origin is a folder on this computer served to the install by the one runner that loads folders: an origin under the unpacked name is refused without it. */
  readonly unpacked?: true
  /** The declaration is to run for its site alone, with no install: what a Crypto and the person's Account may be used for differs from an install's. */
  readonly onTheFly?: true
  /** Why Orivon has turned off what the subject names, if it has (`IntegrationsService.revocationFor`). */
  readonly revocationFor: (subject: RevocationSubject) => string | undefined
}

/** Why this build cannot run the declaration's type in its hosting, or null. */
export function runnableRefusal (declaration: Integration): Refusal | null {
  const hosting = effectiveHosting(declaration) ?? 'none'
  if (RUNNABLE[declaration.type]?.includes(hosting) !== true) return notRunnable(declaration.type)
  // A tunnel opens a TCP stream for each connection; no opener for datagrams exists, so one that carries only those has nothing to run.
  if (declaration.type === 'tunnel' && !declaration.kinds.includes('tcp')) return onlyDatagrams()
  // A dashboard is a page in a tab, so one that names none has nothing to open.
  if (declaration.type === 'dashboard' && declaration.entry === undefined) return noDashboardPage()
  return null
}

/** Each namespace a resolver claims that Orivon or the network keeps for itself, or that Orivon could not route (a name the host-resolver rules and the certificate check would otherwise mishandle). */
function namespaceRefusals (declaration: Integration): readonly Refusal[] {
  if (declaration.type !== 'name-resolution') return []
  return declaration.namespaces.flatMap((namespace): Refusal[] => {
    if (isReservedNamespace(namespace)) return [reservedNamespace(namespace)]
    return namespace === OTHER_NAMES_KEY || installedNamesDescriptor([namespace]) !== undefined ? [] : [unroutableNamespace(namespace)]
  })
}

/**
 * A protocol that lists more schemes than the question names one by one, and each scheme it serves that cannot become a label of an address host,
 * or that the browser or the internet already uses.
 */
function schemeRefusals (declaration: Integration): readonly Refusal[] {
  if (declaration.type !== 'protocol') return []
  const over = declaration.schemes.length > MAX_PROTOCOL_SCHEMES ? [tooManySchemes(declaration.name, declaration.schemes.length, MAX_PROTOCOL_SCHEMES)] : []
  return [...over, ...declaration.schemes.flatMap((scheme): Refusal[] => {
    if (!SCHEME.test(scheme)) return [badScheme(scheme)]
    return isReservedScheme(scheme) ? [reservedScheme(scheme)] : []
  })]
}

/**
 * Each scheme a link scheme lists that the browser keeps for its own pages and links (`orivon`, `orvint`), or that a protocol serves as an
 * address, in the registry now or in the same install: a link of it opens in the browser, so no app may take it.
 */
function linkSchemeRefusals (declaration: Integration, context: DeclarationContext): readonly Refusal[] {
  if (declaration.type !== 'link-scheme') return []
  const served = claimedSchemes(context.entries, (entry) => { const subject = subjectOfEntry(entry); return subject === undefined ? undefined : context.revocationFor(subject) })
  const alongside = (context.alongside ?? []).filter((other): other is ProtocolIntegration => other.type === 'protocol')
  return declaration.schemes.flatMap((scheme): Refusal[] => {
    if (hasReservedSchemePrefix(scheme)) return [reservedLinkScheme(scheme)]
    const by = served.find((claim) => claim.scheme === scheme)?.name ?? alongside.find((other) => other.schemes.includes(scheme) && !isReservedScheme(scheme))?.name
    return by === undefined ? [] : [claimedScheme(scheme, by)]
  })
}

/** A declaration that runs as a page and names none has nothing to start, whatever this build can run. A data source that asks a server runs none. */
function pageRefusal (declaration: Integration): Refusal | null {
  if (effectiveHosting(declaration) !== 'page' || declaration.entry !== undefined) return null
  const runs = declaration.type === 'network-node' || declaration.type === 'crypto' || declaration.type === 'address-list' || declaration.type === 'ai-agent' || declaration.type === 'protocol' || (declaration.type === 'link-scheme' && declaration.opens === 'payment') || (declaration.type === 'data-gathering' && declaration.endpoint === undefined)
  return runs ? noPage(declaration.name) : null
}

/** An AI agent is asked through a page of its own bundle: one that names none, or names one outside the bundle, could never be opened. */
function agentPanelRefusal (declaration: Integration, origin: string): Refusal | null {
  if (declaration.type !== 'ai-agent') return null
  const panel = (declaration as { readonly panel?: unknown }).panel
  if (typeof panel !== 'string' || panel === '') return noAgentPanel(declaration.name)
  return entryCanonicalPath(origin, panel) === null ? agentPanelOutside(declaration.name, panel) : null
}

/** A page cannot gather the content of a record type only a block-hashing reader checks (`readerChecks`): its bytes would reach the site unchecked, so only a source that asks a server may, and its report is no check of its own. */
function pageContentRefusal (declaration: Integration): Refusal | null {
  if (declaration.type !== 'data-gathering' || declaration.endpoint !== undefined || effectiveHosting(declaration) !== 'page') return null
  return declaration.records.some((record) => !(PAGE_SOURCE_RECORD_TYPES as readonly string[]).includes(record) && readerChecks(record)) ? pageHostedContentRecords(declaration.name) : null
}

/** A server named for a record type whose reader reads it from this computer alone: no row of the source would load anything. */
function unreadServerRefusal (declaration: Integration, entries: readonly IntegrationEntry[]): Refusal | null {
  return serverUnread(declaration, entries) ? serverNotRead(declaration.name) : null
}

/** A declaration whose name reads as the browser's own: its name is drawn in the browser's own rows, so it would stand for Orivon there. */
function nameRefusals (declaration: Integration): readonly Refusal[] {
  return readsAsTheBrowser(declaration.name) ? [namedAsBrowser(declaration.name)] : []
}

/** A program runs for an AI model only: a declaration that names one is refused unless every code it provides is a model node's. A code this build holds no definition of is no model's. */
function programRefusals (declaration: Integration, view: StandardsRead['view']): readonly Refusal[] {
  if (declaration.capabilities?.native === undefined) return []
  const codes = declaration.type === 'network-node' ? declaration.codes : []
  return codes.length > 0 && codes.every((code) => view.lookup(code)?.nodeKind === 'model') ? [] : [programNotForAModel(declaration.name)]
}

/** `reach` is what the reach rules refuse of `uses`: all of it for a declaration that runs for its site, and for an install what stays once the optional uses it names are left off (`judgedUses`). */
function checksOf (declaration: Integration, context: DeclarationContext, uses: readonly PlannedUse[], reach: readonly Refusal[]): readonly Refusal[] {
  const { origin, entries, standards, alongside = [] } = context
  if (integrationPrincipal(origin, declaration.id) === null || isReservedOrigin(origin) || (isUnpackedOrigin(origin) && context.unpacked !== true)) return [unsafeOrigin(origin)]
  const turnedOff = context.revocationFor(subjectOfDeclaration(declaration, origin, declarationHashOf(declaration)))
  if (turnedOff !== undefined) return [revoked(turnedOff)]
  const gate = context.skipRunnableGate === true ? null : runnableRefusal(declaration)
  const cycle = cycleRefusal(declaration, origin, entries, alongside)
  const page = pageRefusal(declaration) ?? agentPanelRefusal(declaration, origin) ?? pageContentRefusal(declaration) ?? unreadServerRefusal(declaration, entries)
  return [
    ...(gate === null ? [] : [gate]),
    ...(page === null ? [] : [page]),
    ...nameRefusals(declaration),
    ...governanceRefusals(declaration, origin, standards.view),
    ...redefinitionRefusals(declaration, origin, entries, standards.view),
    ...namespaceRefusals(declaration),
    ...schemeRefusals(declaration),
    ...programRefusals(declaration, standards.view),
    ...linkSchemeRefusals(declaration, context),
    ...accountRefusals(declaration, standards.view, alongside),
    ...paymentRefusals(declaration, uses, standards.view, alongside),
    ...(context.onTheFly === true ? onTheFlyWalletRefusals(declaration, origin) : context.skipRunnableGate === true ? [] : walletCodeRefusals(declaration)),
    ...reach,
    ...(cycle === null ? [] : [cycle])
  ]
}

/**
 * Every reason `declaration` may not be installed or run for its site, in words. Install and on-the-fly use both ask it;
 * only an install also refuses a private window (`buildInstallPlan`).
 */
export function checkDeclaration (declaration: Integration, context: DeclarationContext): readonly Refusal[] {
  const uses = plannedUses(declaration, context.standards)
  return checksOf(declaration, context, uses, installReachRefusals(declaration, uses, context.standards.view))
}

/**
 * The uses of `declaration` the reach rules leave it, and the optional ones they refuse, which are left off. An integration is added with the first and never given the second; a declaration
 * a site runs for itself is refused whole (`checkDeclaration`), since there is no question for it to say what was left off in.
 */
export function judgedUses (declaration: Integration, uses: readonly PlannedUse[], view: ReachView): JudgedUses {
  return judgeUses(declaration, uses, (considered) => installReachRefusals(declaration, considered, view))
}

export interface PlanItem {
  /** The registry id: the site's origin, then the declaration's id. */
  readonly id: string
  /** Null only when the site's address cannot name a publisher, which refuses the item. */
  readonly principal: Principal | null
  readonly declaration: Integration
  /** SHA-256 of the declaration as read, which the grant record pins. */
  readonly declarationHash: string
  /** The rows to add, one for each key the declaration lists. */
  readonly entries: readonly NewInstalled[]
  readonly grants: readonly PlannedGrant[]
  /** The uses the integration is offered and can be granted: its declared uses less `leftOff`. */
  readonly uses: readonly PlannedUse[]
  /** The optional uses a reach rule of this version refuses to the integration: it is added without them, and nothing offers or grants them. */
  readonly leftOff: readonly LeftOffUse[]
  /** The paths in the site's bundle that the integration needs at run time; empty when it runs from its declaration alone. */
  readonly files: readonly string[]
  /** Why the item cannot be installed; empty when it can. */
  readonly refusals: readonly Refusal[]
  /** The declaration holds no grant and uses no code, and leaves nothing off, so an install adds it without a question: a library. */
  readonly asksNothing: boolean
}

export interface InstallPlan {
  /** The canonical origin of the offering site. */
  readonly origin: string
  /** The package the site's integrations make, which no other site holds. Absent only when the site's address cannot name a publisher, and then every item is refused. */
  readonly package: PlanPackage | undefined
  /** The root the declarations were read at, which the bundle is pinned at. Absent for a site not served from content. */
  readonly root: ContentAddress | undefined
  /** The manifest read, so the bundle is fetched from the same root and the same manifest. */
  readonly read: FirstManifestApp
  /** The offering site's score, as a consent surface reads it. */
  readonly score: SofteningAnswer
  readonly items: readonly PlanItem[]
  /** Some item that can be installed needs files from the site at run time. */
  readonly needsBundle: boolean
}

export type InstallPlanResult =
  | { readonly ok: true, readonly plan: InstallPlan }
  | { readonly ok: false, readonly refusal: Refusal }

export interface InstallPlanDeps {
  readonly loader: Pick<Loader, 'readManifest'> & Partial<Pick<Loader, 'pinFor'>>
  readonly integrations: Pick<IntegrationsService, 'entries' | 'privateSession' | 'revocationFor' | 'holdsUnreadable' | 'holdsUnreadableId' | 'holdsPastCapId' | 'roomForRows' | 'roomForRecords' | 'blockedFiles' | 'noteBlocked'> & Partial<Pick<IntegrationsService, 'keptHoldsAlone'>>
  /** Which site holds which package name. A site's integrations are added or updated only under a name no other site holds. */
  readonly packageNames: PackageNames
  readonly standards: StandardsRead
  readonly softeningFor: SofteningLookup
  readonly now: () => number
  /** See `DeclarationContext.skipRunnableGate`. */
  readonly skipRunnableGate?: boolean
  /** See `DeclarationContext.unpacked`. Set in the runner's deps and never by a request. */
  readonly unpacked?: true
}

export interface InstallPlanRequest {
  /** Any address of the offering site; its origin is what is read. */
  readonly hintedUrl: string
  /** The declarations to plan, by id. Omitted, every declaration the site makes. */
  readonly ids?: readonly string[] | undefined
  /** Stops waiting for the manifest after this many milliseconds. */
  readonly boundMs?: number | undefined
  /** The origin of the page that asked for this install: the package it adds replaces the version of the same name that page (or the origin holding it) asked for. */
  readonly askedBy?: string | undefined
  /** The manifest an earlier step of this install read (`readSite`), planned as it is instead of being read again: the files fetched for it are of the same root. */
  readonly read?: FirstManifestApp | undefined
}

/** Integrations are added in a normal window only. The first line of every entry point that reads. */
export function privateRefusal (integrations: Pick<IntegrationsService, 'privateSession'>): Refusal | null {
  return integrations.privateSession ? privateWindow() : null
}

/** The paths in the site's bundle that the declaration runs from; for an extension, the package it installs from. */
export function runFilesOf (declaration: Integration): readonly string[] {
  const hosting = effectiveHosting(declaration)
  const paths = [
    hosting === 'page' ? declaration.entry : undefined,
    hosting === 'component' ? declaration.module : undefined,
    hosting === 'component' && declaration.type !== 'library' && declaration.module?.endsWith('.wasm') === true ? gluePathOf(declaration.module) : undefined,
    declaration.type === 'network-node' ? declaration.runner : undefined,
    declaration.type === 'extension' ? declaration.crx : undefined,
    declaration.type === 'standard' ? declaration.module : undefined,
    declaration.panel
  ]
  return [...new Set(paths.filter((path): path is string => path !== undefined))]
}

/** The paths in the site's bundle that an install fetches: what the declaration runs from, and the icon it is drawn with. */
export function filesOf (declaration: Integration): readonly string[] {
  return [...new Set([...runFilesOf(declaration), ...(declaration.icon === undefined ? [] : [declaration.icon])])]
}

/** A library is added without a question, so only from a site whose files the person keeps or whose integrations they have added (or are adding in the same step). */
function libraryRefusals (declaration: Integration, others: readonly Integration[], origin: string, kept: boolean, entries: readonly IntegrationEntry[]): readonly Refusal[] {
  if (declaration.type !== 'library' || kept) return []
  const trusted = others.some((other) => other.type !== 'library') || entries.some((entry) => !entry.builtIn && entry.origin === origin && entry.type !== 'library')
  return trusted ? [] : [libraryNeedsKeptSite(origin)]
}

function itemOf (declaration: Integration, others: readonly Integration[], read: FirstManifestApp, deps: InstallPlanDeps, kept: boolean): PlanItem {
  const origin = read.canonicalOrigin
  const principal = integrationPrincipal(origin, declaration.id)
  const declarationHash = declarationHashOf(declaration)
  const declared = plannedUses(declaration, deps.standards)
  const judged = judgedUses(declaration, declared, deps.standards.view)
  const entries = deps.integrations.entries()
  const id = registryIdOf(origin, declaration)
  const refusals = [
    ...checksOf(declaration, { origin, entries, standards: deps.standards, alongside: others, revocationFor: deps.integrations.revocationFor, ...(deps.skipRunnableGate === true ? { skipRunnableGate: true } : {}), ...(deps.unpacked === true ? { unpacked: true as const } : {}) }, declared, judged.refusals),
    ...libraryRefusals(declaration, others, origin, kept, entries),
    ...(deps.integrations.holdsUnreadableId(id) && !entries.some((entry) => entry.id === id) ? [heldEntryRefusal(deps.integrations, id, declaration.name)] : [])
  ]
  const grants = grantsOf(declaration, deps.standards)
  return {
    id,
    principal,
    declaration,
    declarationHash,
    entries: [
      ...rowKeysOf(declaration, read.manifest.package?.gui).map((key): NewInstalled => ({ builtIn: false, origin, declaration, declarationHash, key, installedAt: deps.now() })),
      ...declaredRowsOf(declaration).map((facts): NewInstalled => ({ builtIn: false, origin, declaration, declarationHash, key: facts.record, installedAt: deps.now(), row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))
    ],
    grants,
    uses: judged.uses,
    leftOff: judged.leftOff,
    files: filesOf(declaration),
    refusals,
    asksNothing: grants.length === 0 && judged.uses.length === 0 && judged.leftOff.length === 0
  }
}

/**
 * `items` with a refusal on each installable item whose rows would not fit among the rows installed.json has left, or whose record would not fit among
 * the records grants.json has left (one for each item), in the order of the plan. An item whose id the registry holds already is not counted: the add
 * leaves it out, so it needs no room. A component and the libraries it links stand or fall together: a component without its library does not run,
 * and a library without its component is never added alone, so when either does not fit, none of them is taken. A component does not declare which
 * libraries it links, so every library of the plan counts as linked to every component of it.
 */
function withRoomFor (items: readonly PlanItem[], room: { readonly rows: number, readonly records: number }, held: ReadonlySet<string>): PlanItem[] {
  const together = (item: PlanItem): boolean => item.declaration.type === 'library' || effectiveHosting(item.declaration) === 'component'
  const counts = (item: PlanItem): boolean => item.refusals.length === 0 && !held.has(item.id)
  let rows = 0
  let records = 0
  const over = items.map((item) => {
    if (!counts(item)) return false
    rows += item.entries.length
    records += 1
    return rows > room.rows || records > room.records
  })
  const groupOver = items.some((item, index) => together(item) && over[index] === true)
  return items.map((item, index) => counts(item) && (over[index] === true || (groupOver && together(item))) ? { ...item, refusals: [tooManyRows(item.declaration.name)] } : item)
}

async function scoreOf (deps: InstallPlanDeps, origin: string): Promise<SofteningAnswer> {
  try {
    return await deps.softeningFor(origin, true)
  } catch {
    return { level: undefined, badge: undefined }
  }
}

/**
 * A library the site declares that a component being added links, which the registry does not hold yet: the component cannot
 * start without it, and a library is never a dependency the person names. One the registry holds is left out, as a second add is refused.
 */
function linkedLibrary (declaration: Integration, declared: readonly Integration[], ids: readonly string[], origin: string, entries: readonly IntegrationEntry[]): boolean {
  if (declaration.type !== 'library') return false
  const linking = declared.some((other) => ids.includes(other.id) && other.type !== 'library' && effectiveHosting(other) === 'component')
  const held = entries.some((entry) => !entry.builtIn && entry.origin === origin && entry.declaration?.type === 'library' && entry.declaration.id === declaration.id)
  return linking && !held
}

/** The manifest the site's address leads to (the one `request.read` holds, when an earlier step read it), or why there is none to plan. Reads nothing of what is installed. */
export async function readSite (deps: Pick<InstallPlanDeps, 'loader' | 'integrations'>, request: Pick<InstallPlanRequest, 'hintedUrl' | 'boundMs' | 'read'>): Promise<{ readonly ok: true, readonly read: FirstManifestApp } | { readonly ok: false, readonly refusal: Refusal }> {
  const refusedHere = privateRefusal(deps.integrations)
  if (refusedHere !== null) return { ok: false, refusal: refusedHere }
  if (request.read !== undefined) return { ok: true, read: request.read }
  const read = await deps.loader.readManifest(request.hintedUrl, request.boundMs)
  const asked = originFromUrl(request.hintedUrl) ?? request.hintedUrl
  if (read.kind === 'unread') return { ok: false, refusal: unreadable(asked, read.reason) }
  if (read.kind === 'website') return { ok: false, refusal: noIntegrations(asked) }
  return { ok: true, read }
}

export async function buildInstallPlan (deps: InstallPlanDeps, request: InstallPlanRequest): Promise<InstallPlanResult> {
  const refusedHere = privateRefusal(deps.integrations)
  if (refusedHere !== null) return { ok: false, refusal: refusedHere }
  const askedOrigin = originFromUrl(request.hintedUrl)
  // Before the site is read, and so before the question: a file that cannot be written would take the answer and lose it, or write over what the version that made the file can read. The loader's
  // canonical origin is always the origin of the address it was asked, so the read can change nothing of this check. It comes first because the packages that read an address are among the rows
  // the file holds back: a site they would read is otherwise reported as unreadable, and the person is not told the file is the cause.
  const blocked = deps.integrations.blockedFiles()
  if (blocked.length > 0 && askedOrigin !== null && isPersistableOrigin(askedOrigin)) {
    deps.integrations.noteBlocked()
    return { ok: false, refusal: listUnreadable(blockedWords(blocked)) }
  }
  const opened = await readSite(deps, request)
  if (!opened.ok) return opened
  const { read } = opened
  const origin = read.canonicalOrigin
  const declared = read.manifest.integrations ?? []
  if (declared.length === 0) return { ok: false, refusal: noIntegrations(origin) }
  const made = packageOf(deps, read, request.askedBy)
  if (!made.ok && made.refusal.code !== 'no-package-name') return made
  // A replacing install is planned against the registry as it will be once the version it replaces is gone.
  const view = made.ok && made.package.replaces !== undefined ? { ...deps, integrations: withoutOrigin(deps.integrations, made.package.replaces) } : deps
  const missing = (request.ids ?? []).find((id) => !declared.some((declaration) => declaration.id === id))
  if (missing !== undefined) return { ok: false, refusal: unknownIntegration(origin, missing) }
  const chosen = request.ids === undefined ? declared : declared.filter((declaration) => request.ids?.includes(declaration.id) === true || linkedLibrary(declaration, declared, request.ids ?? [], origin, view.integrations.entries()))
  const kept = chosen.some((declaration) => declaration.type === 'library') && await deps.loader.pinFor?.(origin) != null
  const items = withRoomFor(chosen.map((declaration) => itemOf(declaration, chosen, read, view, kept)), { rows: view.integrations.roomForRows(), records: view.integrations.roomForRecords() }, new Set(view.integrations.entries().map((entry) => entry.id)))
  // A site that can name a publisher and no package is refused whole; one that cannot has every item refused for it already.
  if (!made.ok && items.some((item) => item.principal !== null)) return made
  return {
    ok: true,
    plan: {
      origin,
      package: made.ok ? made.package : undefined,
      root: read.content,
      read,
      score: await scoreOf(deps, origin),
      items,
      needsBundle: items.some((item) => item.refusals.length === 0 && item.files.length > 0)
    }
  }
}
