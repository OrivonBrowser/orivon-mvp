// What the page of one integration is sent: who it is, what it provides and whether its tests passed at install, how it is
// doing, what it was granted, what it uses from the browser and who answers each of those for it, the sites that use it, its
// update and its answer to 'Allow in private windows'. Pure over the registry's rows and the record of its grants; the
// browser's facts (code titles, integration levels, score, sites' code grants, health) are handed in.
import type { Principal } from '../../broker/policy/principal.js'
import { satisfiesCode } from '../../broker/policy/standard-code.js'
import type { CapabilityKind, Integration, IntegrationType, StandardCode } from '../../contracts/index.js'
import { listedName } from '../../integrations/claimed-schemes.js'
import { entryProvides } from '../../integrations/dependency-graph.js'
import { isVerifiedImplementation } from '../../integrations/grant-record.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { IntegrationHealth } from '../../integrations/health.js'
import { KEY_KIND_BY_TYPE, allowedInPrivateWindows } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { isUnpackedOrigin } from '../../integrations/unpacked-origin.js'
import type { BudgetRow, BudgetSettings } from '../standards/budget-rows.js'
import { connectionLine } from '../standards/connection-levels.js'
import type { ConnectionRating } from '../standards/connection-levels.js'
import { BACKGROUND_EXECUTION, BACKGROUND_GRANT_ID, BROWSER_CALLS_GRANT_ID, BROWSER_CALLS_WORDS, RESOURCE_SHARING_WORDS, SHARE_GRANT_ID, integrationGrantRow, protocolSchemesRow } from '../../standards/risk-table.js'
import type { CodeIcon } from '../consent/code-grant-words.js'
import { useGroupWords } from '../consent/use-group-words.js'
import { VAULT_ENTRY_ID } from './builtins/passwords.js'
import { typeWords } from './install-refusals.js'
import { grantIconOf } from './grant-icons.js'
import type { IntegrationGrantIcon } from './grant-icons.js'
import { KEPT_REMOVE_WARNING } from './kept-words.js'
import { GATEWAYS_GRANT_ID, gatewaysRow } from './gateway-words.js'
import { resolverRow } from './name-form-words.js'
import { NAME_CALLS_GRANT_ID, nameCallsRow } from './name-call-words.js'
import { capabilityRowsOf } from './planned-grants.js'
import type { RowActionLookup } from './row-actions.js'
import { siteOf } from './page-rows.js'
import { unpackedSite } from '../unpacked/unpacked-words.js'
import { groupRowsOf } from './use-groups.js'
import type { UseGroupRow, UseGroupSettings } from './use-groups.js'
import { usesFactsOf } from './uses-facts.js'
import type { UseOption } from './uses-facts.js'
import { isAllowable } from './allow-kind.js'

/** A code grant a site holds, as the browser's ledger lists it. */
export interface SiteCodeGrant {
  readonly origin: string
  readonly code: string
  readonly grantedAt: number
}

export interface LevelFact {
  readonly level: number
  readonly by: string
}

/** What the browser knows that the registry's rows do not say. */
export interface DetailFacts {
  /** The module title of a code ("Alpha network"), or undefined for one nothing here describes. */
  readonly titleOf: (code: string) => string | undefined
  /** The icon a code's rows are drawn with, as the site-info popup draws a site's rows of it; the network's when this is not given. */
  readonly iconOf?: (code: string) => CodeIcon
  readonly healthOf: (entry: IntegrationEntry) => IntegrationHealth
  /** Orivon's level for what it ships, else what the score providers settled for the pinned content. */
  readonly connectionOf: (entry: IntegrationEntry) => Promise<ConnectionRating | 'not rated'>
  /** The Web3 Score of the site that offered the integration, if the providers answer in time. */
  readonly scoreOf?: (origin: string) => Promise<LevelFact | undefined>
  /** Every code grant held by a site now. */
  readonly siteGrants: () => readonly SiteCodeGrant[]
  /** Whether the person switched off the standard that defines a code, read at each ask; absent, or while the registry that holds the switch cannot be read, no code is marked. */
  readonly standardOff?: (code: string) => boolean
  /** Why Orivon turned the row off, if it did. */
  readonly revocationOf?: (entry: IntegrationEntry) => string | undefined
  /** Whether the router passes over the host of this principal now, because it keeps failing. */
  readonly skipped?: (principal: Principal) => boolean
  /** Whether the browser itself answers the group of a code, so that no row does. */
  readonly isCoreAnswered?: (code: string, group: string) => boolean
  /** Whether a row that is on can answer now (`BuiltinHealth.serves`), so a use is answered only by a row that works. */
  readonly serves?: (entry: IntegrationEntry) => boolean
  /** Whether the provider that answers for a row is switched off now (`CodeProvider.switchedOff`), the fact the consent sheet reads to skip it. */
  readonly switchedOff?: (entry: IntegrationEntry) => boolean
  /** What restarts a built-in node, by the id of its row. */
  readonly restarts: RowActionLookup
  /** What deletes the data a built-in that keeps data of its own holds, by the id of its row. */
  readonly clears?: RowActionLookup
  /** What the modules of the browser-only codes a network node provides say it learns, one line for each; undefined for a declaration that provides none. Absent, the grant shows its words alone. */
  readonly browserCallsDetail?: (declaration: Integration) => string | undefined
  /** The names of the USB devices the person approved for an installed Account. */
  readonly approvedDevices?: (principal: Principal) => readonly string[]
  /** Whether the broker's ledger holds `kind` for `principal` now; read at each ask, since the broker starts after the pages. */
  readonly heldKind?: (principal: Principal, kind: CapabilityKind) => boolean
  /** Lets `principal` run the named programs of its declaration, in the broker's ledger. Without it the page offers no Allow for them. */
  readonly allowKind?: (principal: Principal, kind: CapabilityKind, patterns: readonly string[]) => Promise<void>
  /** Whether an installed Account answered another key for an address it gave before. */
  readonly keyChanged?: (principal: Principal) => boolean
  /** When that first happened, when it is known. */
  readonly keyChangedSince?: (principal: Principal) => number | undefined
  /** The metered groups an integration holds with today's use, and the change of a daily budget. Without it the page shows no limits. */
  readonly budgets?: BudgetSettings
  /** The groups of a code an installed integration uses as the install question would offer them, and the change of one. Without it the page lists none and changes none. */
  readonly useGroups?: UseGroupSettings
  /** Whether the build's own list pairs `origin` with a package it carries (`isListedOrigin`): its rows came with the browser, and their tests ran in the build's own tests, so no count is recorded for them. Absent, no row is told apart as one. */
  readonly carried?: (origin: string) => boolean
  /** Why the newer version of a site is not applied, when a record this version of Orivon cannot read holds its integrations back. */
  readonly updateHeldBack?: (origin: string) => string | undefined
  /** Whether a record this version of Orivon cannot read says it runs from the files of the site `origin`, which removing an integration of the site does not free, and adding `declaration` again needs files of the site. */
  readonly keptFiles?: (origin: string, declaration: Integration) => boolean
  /** The name of the folder an unpacked origin is served from, for the line that says where the integration came from; absent, the line says Unpacked alone. */
  readonly folderName?: (origin: string) => string | undefined
}

export interface DetailProvides {
  readonly label: string
  readonly values: readonly string[]
}

export interface DetailGrant {
  readonly id: string
  readonly words: string
  /** What the grant has been used for so far, when that is worth a line (the USB devices the person approved), or what it lets run: the file and the commands of a program. */
  readonly detail?: string
  /** The glyph the page draws beside the words, the one the site-info popup gives the permission this grant most resembles. */
  readonly icon: IntegrationGrantIcon
  readonly risk: number
  readonly optional: boolean
  readonly on: boolean
  /** It is gone and the person may give it back: the page draws an Allow, which asks. */
  readonly allow?: true
}

export type DetailOption = UseOption

export interface DetailUseGroup extends UseGroupRow {
  /** The row's words as the site-info popup words a site's row of the same group: the module's title and the group, "Alpha network (read)". */
  readonly rowWords: string
}

export interface DetailUse {
  readonly code: string
  /** The module's title ("Alpha network"), or the code itself when no module describes it. */
  readonly title: string
  /** The glyph of the code's rows. */
  readonly icon: CodeIcon
  /** "Alpha network (read)": the module's title and the groups the person granted. */
  readonly words: string
  readonly optional: boolean
  readonly why?: string
  /** Who answers it for this integration now, or undefined when nobody does. */
  readonly answeredBy?: string
  /** The row chosen for this integration alone, when one is. */
  readonly chosen?: string
  /** Who answers it for everyone else: the first of `options`. */
  readonly browserDefault?: string
  /** The rows that provide the code and are on, in the person's order, this integration's own left out. */
  readonly options: readonly DetailOption[]
  /** Whether the page offers [Change]. */
  readonly changeable: boolean
  /** The browser itself answers every group the integration was granted of the code, so no row is asked. */
  readonly byBrowser?: true
  /** The name of a row chosen for this integration alone that the router passes over now, so the browser's order answers instead. */
  readonly notAnswering?: string
  /** Each group of the code the install question offered, on or off now, with the words and the risk the person was shown. Absent when the page cannot change them. */
  readonly groups?: readonly DetailUseGroup[]
  /** Set when the integration holds a grant of the code and the person switched off the standard that defines it in Settings: the grant is kept and serves nothing until the switch is on. */
  readonly standardOff?: true
}

export interface DetailSite {
  readonly site: string
  readonly grantedAt: number
  /** Set when every grant the site holds that this integration answers is of a standard the person switched off: none of them serves now. */
  readonly standardOff?: true
}

export interface DetailVerification {
  readonly verified: boolean
  readonly words: string
  /** Set when the row came with the browser and records no count: its hero says so in place of a verified chip. */
  readonly carried?: true
}

export interface DetailHealth {
  readonly status: IntegrationHealth['status']
  readonly reason?: string
  readonly since?: number
}

export interface EntryDetail {
  readonly id: string
  readonly name: string
  readonly type: IntegrationType
  readonly builtIn: boolean
  readonly origin?: string
  readonly site?: string
  /** The type, then the codes it provides. */
  readonly chips: readonly string[]
  readonly score?: LevelFact
  readonly about: string
  readonly provides: readonly DetailProvides[]
  readonly verification?: DetailVerification
  readonly connection?: string
  readonly health: DetailHealth
  readonly canRestart: boolean
  /** The row keeps data of its own that the person can delete without removing the row (a built-in has no remove). */
  readonly canClearData?: true
  readonly grants: readonly DetailGrant[]
  readonly uses: readonly DetailUse[]
  /** The metered groups the integration holds, each with today's use against its daily budget; empty for one that holds none. */
  readonly budgets: readonly BudgetRow[]
  readonly usedBy: readonly DetailSite[]
  /** `hash`: the declaration the person accepted. `version`: the manifest's own, when the record kept one. `heldBack`: why a newer version of the site is not applied, when it is not. */
  readonly update: { readonly hash?: string, readonly version?: string, readonly installedAt: number, readonly heldBack?: string }
  readonly privateWindows: { readonly settable: boolean, readonly allowed: boolean, readonly words: string }
  /** Why Orivon turned this integration off; set, the page shows no switch. */
  readonly turnedOffByOrivon?: string
  readonly removable: boolean
  /** What a person is told before removing it, when removing it would leave them unable to add it back for now. */
  readonly removeWarning?: string
}

const ABOUT: Readonly<Record<IntegrationType, string>> = {
  account: 'Keeps keys and signs for the sites you let use it.',
  crypto: 'Knows how a cryptocurrency works, for every site that asks.',
  'address-list': 'Supplies the addresses your sites see for a cryptocurrency, and holds no keys.',
  payment: 'Carries out a payment from one currency to another.',
  'network-node': 'Reaches a network for your sites.',
  tunnel: 'Carries the traffic of your browser.',
  'name-resolution': 'Turns names into the records that say where a site is.',
  'data-gathering': 'Gathers the records that sites and the browser ask for.',
  'web3-score': 'Judges sites. Its verdicts are the shields you see beside an address.',
  extension: 'Adds features to the pages you visit.',
  library: 'Code that sites share, with no data and no permissions of its own.',
  standard: 'Defines codes that sites use to ask for things.',
  catalogue: 'Suggests sites and apps to open.',
  dashboard: 'The page a new tab opens.',
  search: 'Answers what you type in the address bar.',
  'link-scheme': 'Opens the links of the schemes it lists.',
  'ai-agent': 'Turns what you ask into calls to the standards you let it use.',
  protocol: 'Opens the addresses of the schemes it lists, such as web3://, and serves their pages.'
}

const WIDGET_ABOUT = 'A small page of this site that a dashboard can show.'
const WIDGET_PRIVATE = 'A dashboard in a private window can show it there. It runs as its site and keeps what that site holds in that window, and it is forgotten when the window closes.'
const COPY_WORDS = 'It runs there as a copy. What changes there is forgotten when the window closes, but it can see the sites that use it in that window.'
const LATER = 'A private window that is already open is not changed.'
const ACCOUNT_COPY = 'It starts there with a copy of its own storage, so the same keys sign there. The copy is deleted when the private window ends, and a key created there is lost with it.'
const BUILT_IN_WORDS = 'Orivon runs it there too. What changes there is forgotten when the window closes.'
const EXTENSION_WORDS = 'Whether an extension runs in a private window is set on the extensions page, in its details.'
const VAULT_WORDS = 'Saved passwords are not offered in a private window.'
const PAYMENT_WORDS = 'Payments are not available in a private window.'

/** What the switch 'Allow in private windows' says it does for this integration. */
export function privateWindowsWords (entry: Pick<IntegrationEntry, 'builtIn' | 'type'> & { id?: string }): string {
  if (entry.type === 'payment') return PAYMENT_WORDS
  if (entry.type === 'extension') return EXTENSION_WORDS
  if (entry.id === VAULT_ENTRY_ID) return VAULT_WORDS
  if (entry.builtIn) return `${BUILT_IN_WORDS} ${LATER}`
  return `${entry.type === 'account' ? `${COPY_WORDS} ${ACCOUNT_COPY}` : COPY_WORDS} ${LATER}`
}

const plural = (count: number, word: string): string => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** What the line says of a row that came with the browser and records no count: the build's own tests ran its vectors. */
export const CAME_WITH_BROWSER_WORDS = 'Came with this browser'

/** The line about the tests that ran at install: 'Verified implementation' only when the record earns it (`isVerifiedImplementation`). A row that came with the browser and records no count says so instead of 'Not checked'. */
export function verificationOf (grant: IntegrationGrant | undefined, cameWithBrowser = false): DetailVerification {
  const run = grant?.conformance
  if (run === undefined && cameWithBrowser) return { verified: false, words: CAME_WITH_BROWSER_WORDS, carried: true }
  if (run === undefined || run.ran === 0) return { verified: false, words: 'Not checked' }
  if (isVerifiedImplementation(run)) return { verified: true, words: `Verified implementation · ${plural(run.passed, 'test')} passed at install` }
  if (run.failed.length > 0 || run.passed < run.ran) return { verified: false, words: `${String(run.passed)} of ${plural(run.ran, 'test')} passed at install` }
  return { verified: false, words: `${plural(run.passed, 'test')} passed at install` }
}

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

function providesOf (rows: readonly IntegrationEntry[]): DetailProvides[] {
  const first = rows[0]
  if (first === undefined) return []
  const keys = (kind: string): string[] => KEY_KIND_BY_TYPE[first.type] === kind ? unique(rows.map((row) => row.key)) : []
  const lines: DetailProvides[] = [
    { label: 'Codes', values: unique([...rows.flatMap(entryProvides), ...keys('code')]) },
    { label: 'Record types', values: keys('record-type') },
    { label: 'Names ending', values: keys('namespace') },
    { label: first.type === 'protocol' ? 'Address schemes' : 'Link schemes', values: keys('scheme') }
  ]
  return lines.filter((line) => line.values.length > 0)
}

function useWords (title: string | undefined, code: string, groups: readonly string[]): string {
  if (title === undefined) return code
  return groups.length === 0 ? title : `${title} (${groups.join(', ')})`
}

function usesOf (first: IntegrationEntry, all: readonly IntegrationEntry[], grant: IntegrationGrant | undefined, facts: DetailFacts): DetailUse[] {
  const declared = first.declaration?.uses ?? []
  const rows = first.declaration === undefined || grant === undefined || facts.useGroups === undefined ? undefined : groupRowsOf(first.declaration, facts.useGroups.plan(first.declaration), grant.uses, facts.useGroups.view)
  return usesFactsOf(first, all, grant, facts).map((fact): DetailUse => {
    const groups = grant?.uses.find((granted) => granted.code === fact.code)?.groups ?? []
    const listed = rows?.get(fact.code)
    const why = declared.find((each) => each.code === fact.code)?.why
    const title = facts.titleOf(fact.code) ?? fact.code
    return {
      code: fact.code,
      title,
      icon: facts.iconOf?.(fact.code) ?? 'code-network',
      words: useWords(facts.titleOf(fact.code), fact.code, groups),
      optional: fact.optional,
      ...(why === undefined ? {} : { why }),
      ...(fact.answering === undefined ? {} : { answeredBy: fact.answering.name }),
      ...(fact.chosen === undefined ? {} : { chosen: fact.chosen.id }),
      ...(fact.options[0] === undefined ? {} : { browserDefault: fact.options[0].name }),
      options: fact.options,
      changeable: grant !== undefined && (fact.options.length > 1 || fact.chosen !== undefined),
      ...(fact.byBrowser ? { byBrowser: true as const } : {}),
      ...(fact.notAnswering === undefined ? {} : { notAnswering: fact.notAnswering.name }),
      ...(listed === undefined ? {} : { groups: listed.map((group): DetailUseGroup => ({ ...group, rowWords: useGroupWords(title, group.id) })) }),
      // Only a grant the record holds can stop serving: a built-in has none, and the browser's own calls are not gated by the switch.
      ...(groups.length > 0 && facts.standardOff?.(fact.code) === true ? { standardOff: true as const } : {})
    }
  })
}

/** The words of the grant of an entry's type; a resolver that lists `NAMES_0_3` says what that adds, and a protocol the schemes it serves. */
function typeWordsOf (entry: IntegrationEntry): string {
  const declaration = entry.declaration
  if (declaration?.type === 'protocol') return protocolSchemesRow(declaration.schemes).words
  return declaration?.type === 'name-resolution' ? resolverRow(declaration).words : integrationGrantRow(entry.type).words
}

/** The words of the grant that reads a resolver's declared contracts; the id itself when the row no longer declares any. */
function nameCallsWordsOf (entry: IntegrationEntry): string {
  const declaration = entry.declaration
  return declaration?.type === 'name-resolution' && declaration.contracts !== undefined && declaration.contracts.length > 0 ? nameCallsRow(declaration.contracts).words : NAME_CALLS_GRANT_ID
}

/** The words of the grant of a resolver's gateways, naming its hosts; the id itself when the row no longer lists any. */
function gatewayWordsOf (entry: IntegrationEntry): string {
  const declaration = entry.declaration
  return declaration?.type === 'name-resolution' && declaration.gateways !== undefined && declaration.gateways.length > 0 ? gatewaysRow(declaration.gateways).words : GATEWAYS_GRANT_ID
}

/** A stored item that is a server of an earlier shape or a kind row: the ledger holds the kinds, and the page lists them from it. */
const LEDGER_OR_EARLIER = /^(net|capability):/

/** The kinds a USB device, the camera or a program on this computer is held by: the page lists them even when the ledger no longer holds them, shown off. */
const LISTED_WHEN_NOT_HELD: readonly CapabilityKind[] = ['devices.hid', 'media.camera', 'native.run']

/**
 * The rows of the kinds the declaration lists in `capabilities` that the broker's ledger holds for the principal now, in the words the install question drew them, read-only.
 * A USB, camera or program kind the ledger no longer holds is shown off, a camera's or a program's with an Allow. The devices the person approved are named under the USB row, and the file and
 * the commands under a program's, as the question names them.
 */
function heldKindRows (first: IntegrationEntry, facts: DetailFacts): DetailGrant[] {
  const { declaration, principal } = first
  if (principal === undefined || declaration === undefined) return []
  return capabilityRowsOf(declaration).flatMap((row): DetailGrant[] => {
    const kind = row.capability
    if (kind === undefined) return []
    const on = facts.heldKind?.(principal, kind) === true
    if (!on && !LISTED_WHEN_NOT_HELD.includes(kind)) return []
    const devices = kind === 'devices.hid' ? facts.approvedDevices?.(principal) ?? [] : []
    // A device's or the camera's row is read by its words and the approved devices; every other kind keeps the line the question drew.
    const detail = devices.length > 0 ? `${devices.join(', ')} (approved)` : kind === 'devices.hid' || kind === 'media.camera' ? undefined : row.detail
    const allow = isAllowable(kind) && !on && facts.allowKind !== undefined && facts.revocationOf?.(first) === undefined
    return [{ id: row.id, words: row.words, ...(detail === undefined ? {} : { detail }), icon: kind, risk: row.risk, optional: false, on, ...(allow ? { allow: true as const } : {}) }]
  })
}
function grantsOf (first: IntegrationEntry, grant: IntegrationGrant | undefined, facts: DetailFacts): DetailGrant[] {
  const recorded = (grant?.grants ?? []).filter((item) => !LEDGER_OR_EARLIER.test(item.id)).map((item) => {
    const detail = item.id === BROWSER_CALLS_GRANT_ID && first.declaration !== undefined ? facts.browserCallsDetail?.(first.declaration) : undefined
    return {
      id: item.id,
      words: item.id === BACKGROUND_GRANT_ID ? BACKGROUND_EXECUTION.words : item.id === SHARE_GRANT_ID ? RESOURCE_SHARING_WORDS : item.id === BROWSER_CALLS_GRANT_ID ? BROWSER_CALLS_WORDS : item.id === first.type ? typeWordsOf(first) : item.id === NAME_CALLS_GRANT_ID ? nameCallsWordsOf(first) : item.id === GATEWAYS_GRANT_ID ? gatewayWordsOf(first) : item.id,
      ...(detail === undefined ? {} : { detail }),
      icon: grantIconOf(item.id, first.type),
      risk: item.risk,
      optional: item.optional,
      on: item.on
    }
  })
  return [...recorded, ...heldKindRows(first, facts)]
}

/** The sites holding a code grant that something this integration provides answers, one line for each site. */
function sitesUsing (provided: readonly StandardCode[], grants: readonly SiteCodeGrant[], standardOff: (code: string) => boolean): DetailSite[] {
  const earliest = new Map<string, { grantedAt: number, serving: boolean }>()
  for (const held of grants) {
    if (!provided.some((code) => satisfiesCode(code, held.code))) continue
    const before = earliest.get(held.origin)
    earliest.set(held.origin, { grantedAt: Math.min(before?.grantedAt ?? held.grantedAt, held.grantedAt), serving: before?.serving === true || !standardOff(held.code) })
  }
  return [...earliest].map(([origin, { grantedAt, serving }]): DetailSite => ({ site: siteOf(origin), grantedAt, ...(serving ? {} : { standardOff: true as const }) })).sort((a, b) => a.site < b.site ? -1 : a.site > b.site ? 1 : 0)
}

const KEY_CHANGED = 'This Account answered a different key for an address it gave before; the new key was refused.'

const capitalised = (text: string): string => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`

function healthOf (rows: readonly IntegrationEntry[], facts: DetailFacts): DetailHealth {
  const row = rows.find((each) => each.state !== 'off') ?? rows[0]
  if (row === undefined) return { status: 'off' }
  const health = facts.healthOf(row)
  if (row.principal !== undefined && (health.status === 'working' || health.status === 'starting') && facts.keyChanged?.(row.principal) === true) {
    const since = facts.keyChangedSince?.(row.principal)
    return { status: 'failing', reason: KEY_CHANGED, ...(since === undefined ? {} : { since }) }
  }
  return {
    status: health.status,
    ...('reason' in health && health.reason !== undefined ? { reason: health.reason } : {}),
    ...(health.status === 'failing' ? { since: health.since } : {})
  }
}

export interface ResolvedFacts {
  readonly connection: ConnectionRating | 'not rated'
  readonly score: LevelFact | undefined
}

export interface DetailRequest {
  /** Every row of the registry. */
  readonly all: readonly IntegrationEntry[]
  readonly id: string
  readonly grant: IntegrationGrant | undefined
  readonly facts: DetailFacts
  readonly resolved: ResolvedFacts
}

/** The detail of the integration `id`, or undefined when the registry holds no row of it. */
export function entryDetail (request: DetailRequest): EntryDetail | undefined {
  const { all, id, grant, facts, resolved } = request
  const rows = all.filter((row) => row.id === id)
  const first = rows[0]
  if (first === undefined) return undefined
  const provided = unique(rows.flatMap(entryProvides))
  const provides = providesOf(rows)
  const codes = provides.find((line) => line.label === 'Codes')?.values ?? []
  const revoked = facts.revocationOf?.(first)
  const heldBack = first.builtIn || first.origin === undefined ? undefined : facts.updateHeldBack?.(first.origin)
  return {
    id,
    name: listedName(first, all),
    type: first.type,
    builtIn: first.builtIn,
    ...(first.origin === undefined ? {} : { origin: first.origin, site: isUnpackedOrigin(first.origin) ? unpackedSite(facts.folderName?.(first.origin)) : siteOf(first.origin) }),
    chips: first.widget === undefined ? [capitalised(typeWords(first.type)), ...codes.slice(0, 3)] : ['Widget'],
    ...(resolved.score === undefined ? {} : { score: resolved.score }),
    about: first.widget === undefined ? ABOUT[first.type] : WIDGET_ABOUT,
    provides,
    ...(first.builtIn || codes.length === 0 ? {} : { verification: verificationOf(grant, first.origin !== undefined && facts.carried?.(first.origin) === true) }),
    ...(codes.length === 0 ? {} : { connection: connectionLine(resolved.connection) }),
    health: healthOf(rows, facts),
    canRestart: facts.restarts.has(id) && rows.some((row) => row.state !== 'off'),
    ...(facts.clears?.has(id) === true ? { canClearData: true as const } : {}),
    grants: grantsOf(first, grant, facts),
    uses: usesOf(first, all, grant, facts),
    budgets: first.principal === undefined ? [] : facts.budgets?.rowsFor(first.principal) ?? [],
    usedBy: rows.every((row) => row.state === 'off') ? [] : sitesUsing(provided, facts.siteGrants(), facts.standardOff ?? (() => false)),
    update: { ...(first.declarationHash === undefined || first.builtIn ? {} : { hash: first.declarationHash }), ...(first.builtIn || grant?.version === undefined ? {} : { version: grant.version }), installedAt: first.installedAt, ...(heldBack === undefined ? {} : { heldBack }) },
    privateWindows: { settable: first.type !== 'payment' && first.type !== 'extension', allowed: allowedInPrivateWindows(first), words: first.widget === undefined ? privateWindowsWords(first) : WIDGET_PRIVATE },
    ...(revoked === undefined ? {} : { turnedOffByOrivon: revoked }),
    removable: !first.builtIn,
    ...(!first.builtIn && first.origin !== undefined && first.declaration !== undefined && facts.keptFiles?.(first.origin, first.declaration) === true ? { removeWarning: KEPT_REMOVE_WARNING } : {})
  }
}

/** The principal whose record holds this integration's grants, or undefined for a built-in. */
export function principalOf (all: readonly IntegrationEntry[], id: string): Principal | undefined {
  return all.find((row) => row.id === id)?.principal
}
