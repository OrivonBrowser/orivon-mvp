// What the Integrations page is sent: each row of the registry with the words and facts a page cannot work out itself,
// and one record per group of rows (a type and a key) with its heading and whether it can go back to the built-in.
// Pure over the registry's rows; the page decides nothing about what an integration may do.
import { INTEGRATION_TYPES } from '../../contracts/index.js'
import type { IntegrationType } from '../../contracts/index.js'
import { formatStandardCode, parseStandardCode } from '../../broker/policy/standard-code.js'
import { claimedSchemes, listedName } from '../../integrations/claimed-schemes.js'
import { loadFactsOf } from '../../integrations/load-rows.js'
import { backToBuiltIn } from '../../integrations/registry-edit.js'
import { isEngineFirstNamespace } from '../../integrations/reserved.js'
import { onePerIntegration, servingRows } from '../../integrations/serving.js'
import { NODE_KINDS } from '../../standards/module-format.js'
import type { NodeKind } from '../../standards/module-format.js'
import { linkSchemeFile } from '../../standards/link-schemes/index.js'
import { RECORD_TYPES } from '../../standards/record-types/index.js'
import type { IntegrationMark } from '../../trust/integration-mark.js'
import { accountKeyWords, listPathWords } from './account-words.js'
import { loadsFromSource } from './builtins/loading.js'
import { defaultTunnelRow, shownTunnelState } from './builtins/tunnels.js'
import { codeOfStandardId } from './builtins/standards.js'
import { askEachTimeId } from './builtins/link-schemes.js'
import { linkChoiceOf, linkOpeners } from './link-scheme-rows.js'
import type { LinkChoice } from './link-scheme-rows.js'
import { searchFactsOf, servedBy } from './builtins/search.js'
import type { SearchFacts } from './builtins/search.js'
import type { IntegrationHealth } from '../../integrations/health.js'
import { BROWSER_SCOPE, DEFAULTED_TYPES, KEY_KIND_BY_TYPE, OTHER_NAMES_KEY, entriesOf, allowedInPrivateWindows, groupOf as kindOf } from '../../integrations/registry-model.js'
import type { PendingState } from '../verifier/pending-resolvers.js'
import type { EntryState, GroupKind, IntegrationEntry } from '../../integrations/registry-model.js'
import { usesFactsOf } from './uses-facts.js'
import type { UseVia, UsesSource } from './uses-facts.js'

/** What the page needs of a standard module to head a group: its title and words, the kind of node it defines, and the codes a node may answer under it. */
export interface ModuleFacts {
  readonly code: string
  readonly title: string
  /** What the code serves, in the module's own words: a group of network nodes says it under its title. */
  readonly description?: string
  readonly kind: string
  /** The kind of network node the module defines; a module that names none reads as `other`. */
  readonly nodeKind?: NodeKind
  readonly profiles?: Readonly<Record<string, readonly string[]>>
  readonly browserOnly?: true
  readonly coreAnswered?: true
}

/** What the Standards page reads of the module of a standard's code to place the row in a section: the integration type that implements it, the kind of node it defines, and who may ask for it. */
export type PageModule = Pick<ModuleFacts, 'kind' | 'nodeKind' | 'browserOnly' | 'coreAnswered'>

export interface PageHealth {
  readonly status: IntegrationHealth['status']
  readonly reason?: string
  /** The code a row that needs setup is missing a provider of, so the Health view can offer to find one. */
  readonly code?: string
  /** When a failing row started to fail (milliseconds since the epoch). */
  readonly since?: number
  /** Set on a row that needs setup because Orivon could not start it, which no action of the person's would change. */
  readonly startFailed?: true
  /** Set on a row that stands Off for another row's sake, which the person did not choose: the reason says where to turn that row on. */
  readonly heldOff?: true
}

/** One code a row uses, and whether anything answers it for the row: through the browser-wide order, or the one integration named for it. */
export interface PageUse {
  /** The code as the row declares it, profile included. */
  readonly code: string
  readonly optional: boolean
  readonly via: UseVia
  readonly answered: boolean
  /** Nothing answers it and the row does without now, because another family of its uses is answered whole. */
  readonly spared?: true
  /** The name of a row chosen for this one alone that the router passes over now, so the browser-wide order answers. */
  readonly notAnswering?: string
}

/** Who looks up the names under a found domain: the person's own proxy, or a tunnel integration (`name` is absent while the registry cannot say which). */
export type PageFoundCarrier = { readonly kind: 'proxy' } | { readonly kind: 'integration', readonly name?: string }

/** What the Name resolution page says of a row of a closed namespace's group (`PageRow.pending`). `held`: the engine row of a group the registry holds, closed for a resolver not added, which has no place of its own to choose. */
export type PagePending =
  | { readonly kind: 'resolver', readonly state: PendingState, readonly reason: string, readonly canTryAgain: boolean }
  | { readonly kind: 'engine', readonly first: boolean, readonly canPlace: boolean, readonly held?: true }

/** Who holds a grant of a standard that is off, as two counts: a holder is counted once however many of the standard's codes and groups it holds. */
export interface StandardHolders {
  readonly sites: number
  readonly integrations: number
}

export interface PageRow {
  readonly id: string
  readonly key: string
  readonly type: IntegrationType
  readonly name: string
  readonly builtIn: boolean
  /** Set on the engine row of a group of name resolvers (shown as Orivon): the browser's own networking, which no integration is. It has no Remove and no page of its own. */
  readonly engine?: true
  /** The site that offered an installed row, as the address bar would show it; absent for a built-in. */
  readonly site?: string
  /** The server an installed row of a data-gathering declaration asks for its records, when the declaration names one. */
  readonly endpoint?: string
  /** What the declaration of an installed row of the load order said of loading through it (`LoadRowDeclaration.note`), when it worded the row: the integration's own words, which a surface quotes. */
  readonly rowNote?: string
  readonly state: EntryState
  /** From 0, within the rows of its group. */
  readonly order: number
  readonly isDefault: boolean
  readonly health: PageHealth
  /** Whether a private window runs the row. */
  readonly privateWindows: boolean
  /** Why Orivon turned the row off, when it did: such a row cannot be switched on or made the default. */
  readonly turnedOff?: string
  /** Set when the provider that answers for the row is switched off now, by the person or by the run: the row stays on, and the router walks past it. */
  readonly switchedOff?: true
  /** A widget a site offers, kept as a row of the dashboard type: it is never a dashboard a new tab can open. */
  readonly widget?: true
  /** A few words on the row: the node a built-in works through, where an Account keeps its keys, the path an Address list derives. */
  readonly note?: string
  /** The id of the bundled mark a built-in shows beside its name; never set on an installed row. */
  readonly icon?: string
  /** The code a standard's row defines (`ETH_NET_0_1`); set on the rows of the standard type only. */
  readonly code?: string
  /** The module of the code, set on a standard's row whose code a module of the browser defines; absent for an installed code. */
  readonly module?: PageModule
  /** The sites and integrations that hold a grant of a standard that is off, which the broker refuses. Set by the domain (`./standard-holders.ts`) on a standard row that is off and has holders, not by `pageList`. */
  readonly held?: StandardHolders
  /** Set on the engine row of a group made for a domain found for a proxy or a tunnel integration (`found-rows.ts`). It has no grip and no page, and its switch and Forget act on the record of found domains, not on the registry. */
  readonly found?: { readonly carrier: PageFoundCarrier }
  /** Set on the rows of a group made for a namespace whose name resolver the build lists and the profile has not added (`pending-rows.ts`): the resolver's row, with where it stands, why and whether Try again is offered, and the engine row, with whether the person placed it first. Neither has a page, and their order and Try again act on the record of those resolvers, not on the registry. */
  readonly pending?: PagePending
  /** The codes the row uses, each with who answers it for the row; absent for a row that uses none. */
  readonly uses?: readonly PageUse[]
  /** A Web3 Score provider's block list, when this build has the switch: whether it is used, and what the browser holds of it. Set by the domain, not by `pageList`. */
  readonly blockList?: PageBlockList
  /** An installed Crypto or Address list whose tests at install all passed, with at least one that expected an answer. Set by the domain, not by `pageList`. */
  readonly verified?: true
  /** An installed Account whose declaration keeps keys on this computer: removing it deletes them with its own storage, so Remove says so first. Set by the domain (`./row-decorators.ts`), not by `pageList`. */
  readonly keepsKeys?: true
  /** The words that name the row a package keeps this row in step with ("the gateways row of Load sites from"): the row has no switch. Set by the domain (`./in-step-rows.ts`), not by `pageList`. */
  readonly followsRow?: string
  /** What a search engine's row is to the address bar: the mode it searches in, the id Settings keeps for it and the address it opens. Set on a row of the search type only. */
  readonly search?: SearchFacts
  /** What the Web3 Score providers say of the integration, drawn as a Web3, Web2.5, Web2 or Web? mark; absent for a row that is no integration's code to judge. Set by the domain (`./integration-marks.ts`), not by `pageList`. */
  readonly mark?: IntegrationMark
}

export interface PageBlockList {
  readonly on: boolean
  /** "1,203 rules", "none published"; absent before the provider was asked. */
  readonly note?: string
}

/** A stored row of the page, by what addresses it. */
export interface ServingRow {
  readonly id: string
  readonly key: string
}

/** What a link scheme's links do, in the person's three words, and which rows can open them inside Orivon: none means the choice 'orivon' is unavailable. */
export interface PageLinkChoice {
  readonly current: LinkChoice
  readonly openers: readonly ServingRow[]
  /** What the scheme's links open, in the person's words: the `about` of its link-scheme file. Absent for a scheme with no file. */
  readonly about?: string
}

export interface PageGroup {
  readonly type: IntegrationType
  readonly key: string
  readonly kind: GroupKind
  /** Whether the key keeps one default row, which is a different thing from the row that is active. */
  readonly keepsDefault: boolean
  /** 'Alpha network · ALPHA_NET_0_1_READONLY'; null for a type with one list. */
  readonly heading: string | null
  /** A key the browser knows a code for and no row serves: neither one of its own nor one listed under another key. */
  readonly empty: boolean
  /** The rows, stored under another key, that serve this key: the group lists each beside its own rows. */
  readonly servedBy: readonly ServingRow[]
  readonly canGoBack: boolean
  readonly backWords: 'Back to built-in' | 'Ask each time'
  /** The kind of node the group's code is, on every group of a network node and on no other: the page draws a heading where it changes. */
  readonly nodeKind?: NodeKind
  /** What the group's code is called ('Ether price'), on a group of a network node whose module the browser holds: the page names the code by it. */
  readonly title?: string
  /** What the group's code serves, in its module's words, on the same groups as `title`. */
  readonly serves?: string
  /** Set on a group of name resolvers whose names the internet's DNS answers (`.com`, every other name): a move above the engine row needs the person's confirmation (`move`). */
  readonly engineFirst?: true
  /** What the group's heading is followed by, for a scheme whose links never reach an app. Absent for any other group. */
  readonly note?: string
  /** Set on the group of a link scheme, whose rows are the three choices the page offers (`LinkChoice`); absent on any other group. */
  readonly linkChoice?: PageLinkChoice
}

/** What a link scheme's group says while a protocol serves that scheme as an address: the browser opens its links itself. */
export const CLAIMED_SCHEME_NOTE = 'Opens in the browser through Protocols'

/**
 * The place a record type no source gathers yet holds in the load order. It is no row of any group: Loading draws it
 * where `order` puts it among the data-gathering rows, until a source of its type is among them.
 */
export interface PageGap {
  readonly id: string
  readonly key: string
  /** Its place in the list of every data-gathering row, as the rows' `order` counts. */
  readonly order: number
  /** The id of the bundled mark of its record type, when the build bundles one. */
  readonly icon?: string
}

/** What the Tunnel list reads of the browser's own tunnel setting: whether the whole browser is sent through a tunnel, and which one carries what has no choice of its own. */
export interface BrowserTunnelFacts {
  /** `network.tunnel.everywhere`. */
  readonly everywhere: boolean
  /** The default tunnel as the routes read it now: an installed tunnel only while one is switched on, else a built-in one. */
  readonly kind: 'nym' | 'socks5' | 'integration'
}

export interface PageList {
  readonly rows: readonly PageRow[]
  readonly groups: readonly PageGroup[]
  readonly gaps: readonly PageGap[]
  /** `web3.scoreMix`, when this build has the switch: whether every Web3 Score provider that is on is asked. Set by the domain, not by `pageList`. */
  readonly scoreMix?: boolean
  /** `ai.agent`, when this build has the switch: whether an AI agent may run. Set by the domain, not by `pageList`. */
  readonly agentsOn?: boolean
  /** The browser's tunnel setting, when this build has it. Set by the domain, not by `pageList`. */
  readonly browserTunnel?: BrowserTunnelFacts
  /** The vetted icon of each installed integration that has a good one, as a `data:` URL, by row id: one copy for the rows of an integration that lists several keys. Set by the domain, not by `pageList`. */
  readonly icons?: Readonly<Record<string, string>>
  /** The sites records this version cannot read are kept for, with the words that say what they hold and the way out. Set by the domain; absent when none is kept. */
  readonly kept?: readonly KeptSiteFacts[]
  /** The records and rows this version cannot read that name no site, which no site's card counts, with the same words. Set by the domain; absent when there are none. */
  readonly keptNoSite?: Omit<KeptSiteFacts, 'origin'>
  /** The copies of grants.json that set-asides kept, the newest first, up to the most the view lists; absent when there are none. */
  readonly copies?: readonly SetAsideCopyFacts[]
  /** How many older copies the list leaves out. */
  readonly copiesMore?: number
  /** Whether integrations may be loaded from a folder, and how many folders are loaded; absent when this build has no switch. Set by the domain, not by `pageList`. */
  readonly unpacked?: { readonly on: boolean, readonly count: number }
  /** The ids of the load order's rows that the browser recommends an order for (its built-in rows and those of the packages the build carries), in the order a fresh profile holds them: what Restore puts back. Set by the domain, not by `pageList`. */
  readonly recommendedLoad?: readonly string[]
  /** The schemes that share an identity, where two or more are served now: each group in the person's order, the first the one taken at its word. Set by the domain, not by `pageList`; absent when no identity is shared. */
  readonly schemeOrder?: readonly SchemeOrderGroup[]
}

/** The schemes served now that declare one identity (the record type their addresses name), in the person's order; `name` is that record type's name as a person calls it, the identity itself when none has it. */
export interface SchemeOrderGroup {
  readonly identity: string
  readonly name: string
  readonly claims: readonly SchemeOrderClaim[]
}

/** One scheme of a `SchemeOrderGroup`: the row that serves it and the words the page draws it by. */
export interface SchemeOrderClaim {
  /** The row's id and key (its scheme), which a move names it by. */
  readonly id: string
  readonly key: string
  /** The name the row is listed by. */
  readonly name: string
}

export interface KeptSiteFacts {
  readonly origin: string
  readonly records: number
  readonly words: string
  /** What the second press says it does. */
  readonly confirm: string
}

export interface SetAsideCopyFacts {
  readonly name: string
  readonly at: number
}

/** The words for a row's health when nothing reports it: a switched-off row is off, any other works. */
export function defaultHealth (entry: IntegrationEntry): IntegrationHealth {
  return entry.state === 'off' ? { status: 'off' } : { status: 'working' }
}

/** What the page is told of a row's health: the status and its reason, the code a row lacks a provider of, whether Orivon could not start it, and since when a row fails. */
function pageHealth (health: IntegrationHealth): PageHealth {
  return {
    status: health.status,
    ...('reason' in health && health.reason !== undefined ? { reason: health.reason } : {}),
    ...(health.status === 'needs-setup' && health.code !== undefined ? { code: health.code } : {}),
    ...(health.status === 'needs-setup' && health.startFailed === true ? { startFailed: true as const } : {}),
    ...(health.status === 'needs-setup' && health.heldOff === true ? { heldOff: true as const } : {}),
    ...(health.status === 'failing' ? { since: health.since } : {})
  }
}

export function siteOf (origin: string): string {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

/** The code a standard's row defines: the one its declaration names, or the one a built-in standard's id carries. */
function standardCodeOf (entry: IntegrationEntry): string | undefined {
  if (entry.type !== 'standard') return undefined
  return entry.declaration?.type === 'standard' ? entry.declaration.code : codeOfStandardId(entry.id)
}

/** The facts of the module of the browser that defines `code`, which the Standards page places its row by; undefined for a code no module of the browser defines (an installed code). */
function moduleOfCode (code: string | undefined, modules: readonly ModuleFacts[]): PageModule | undefined {
  const found = code === undefined ? undefined : modules.find((module) => module.code === moduleCodeOf(code))
  if (found === undefined) return undefined
  return { kind: found.kind, ...(found.nodeKind === undefined ? {} : { nodeKind: found.nodeKind }), ...(found.browserOnly === true ? { browserOnly: true as const } : {}), ...(found.coreAnswered === true ? { coreAnswered: true as const } : {}) }
}

/** The module a code belongs to: the code without its profile. */
function moduleCodeOf (key: string): string | undefined {
  const parsed = parseStandardCode(key)
  if (parsed === null) return undefined
  const { profile: _, ...rest } = parsed
  return formatStandardCode(rest)
}

/** The kind of node a code is: the one its module names, `other` when it names none or when no module of the browser is the code's (an installed code). */
function nodeKindOf (key: string, modules: readonly ModuleFacts[]): NodeKind {
  const code = moduleCodeOf(key)
  return modules.find((module) => module.code === code)?.nodeKind ?? 'other'
}

/** The title and the words of the module a code belongs to; none for a code no module of the browser defines (an installed code). */
function moduleWordsOf (key: string, modules: readonly ModuleFacts[]): { readonly title?: string, readonly serves?: string } {
  const code = moduleCodeOf(key)
  const module = modules.find((each) => each.code === code)
  if (module === undefined) return {}
  return { title: module.title, ...(module.description === undefined || module.description === '' ? {} : { serves: module.description }) }
}

/**
 * `groups` with the groups of network nodes put under their kinds, in the order of `NODE_KINDS` and, inside a kind, in
 * the order they had. Every other group keeps its place: a group of a network node takes the place of another one.
 * The rows keep the order of the groups as they were: only the list of Nodes reads the groups' order.
 */
function underTheirKinds (groups: readonly PageGroup[]): PageGroup[] {
  const rank = (group: PageGroup): number => NODE_KINDS.indexOf(group.nodeKind ?? 'other')
  const sorted = groups.filter((group) => group.type === 'network-node').sort((a, b) => rank(a) - rank(b))
  let next = 0
  return groups.map((group) => group.type === 'network-node' ? sorted[next++] as PageGroup : group)
}

/**
 * `groups` with the group of "Every other name" after the groups of the other namespaces: it takes what none of them answers, so the page reads the namespaces in the order a name is
 * tried, whichever of the registry's rows stands first. The groups of every other type keep their places.
 */
function otherNamesLast (groups: readonly PageGroup[]): PageGroup[] {
  const at = groups.findIndex((group) => group.type === 'name-resolution' && group.key === OTHER_NAMES_KEY)
  const last = groups.reduce((found, group, index) => group.type === 'name-resolution' ? index : found, -1)
  if (at === -1 || at === last) return [...groups]
  return [...groups.slice(0, at), ...groups.slice(at + 1, last + 1), groups[at] as PageGroup, ...groups.slice(last + 1)]
}

/** The heading over a group's rows. A type with one list has none. */
export function headingFor (type: IntegrationType, key: string, modules: readonly ModuleFacts[]): string | null {
  switch (KEY_KIND_BY_TYPE[type]) {
    case 'type': return null
    case 'code': {
      const code = moduleCodeOf(key)
      const title = code === undefined ? undefined : modules.find((module) => module.code === code)?.title
      return title === undefined ? key : `${title} · ${key}`
    }
    case 'namespace': return key === OTHER_NAMES_KEY ? 'Every other name' : `Names ending ${key}`
    case 'record-type': return `Records of type ${key}`
    case 'scheme': return type === 'protocol' ? `${key}:// addresses` : `${key}: links`
    case 'scope': return key === BROWSER_SCOPE ? 'The whole browser' : `Only ${siteOf(key)}`
  }
}

/**
 * The keys a type's rows are listed under even before any row answers them, so an unserved code is visible, and so is a
 * record type no source gathers yet (Loading draws it as 'no source yet'). A record type no load takes from a source is not one.
 */
export function expectedKeys (type: IntegrationType, modules: readonly ModuleFacts[]): string[] {
  if (type === 'data-gathering') return RECORD_TYPES.map((definition) => definition.recordType).filter(loadsFromSource)
  if (KEY_KIND_BY_TYPE[type] !== 'code') return []
  const keys: string[] = []
  for (const module of modules) {
    if (module.kind !== type || module.browserOnly === true || module.coreAnswered === true) continue
    keys.push(module.code, ...Object.keys(module.profiles ?? {}).map((profile) => `${module.code}_${profile}`))
  }
  return keys
}

/** What the page reads of a link scheme's group: the choice its links have, the rows that can open them and, when the scheme has a file, what its links open. */
function linkChoiceView (entries: readonly IntegrationEntry[], scheme: string, revoked: (entry: IntegrationEntry) => boolean): PageLinkChoice {
  const about = linkSchemeFile(scheme)?.about
  return {
    current: linkChoiceOf(entries, scheme),
    openers: linkOpeners(entries, scheme, revoked).map(({ id, key: storedKey }) => ({ id, key: storedKey })),
    ...(about === undefined ? {} : { about })
  }
}

function groupOf (entries: readonly IntegrationEntry[], type: IntegrationType, key: string, modules: readonly ModuleFacts[], revoked: (entry: IntegrationEntry) => boolean, claimed: ReadonlySet<string>): PageGroup {
  const rows = entriesOf(entries, type, key)
  const firstBuiltIn = rows.find((row) => row.builtIn)
  // One row can serve several codes while standing under one key: it is listed under each of them, and its own key lists it as its own.
  const own = new Set(rows.map((row) => row.id))
  const servedBy = onePerIntegration(servingRows(entries.filter((row) => row.type === type), key, { revoked })).filter((row) => !own.has(row.id))
  const back = backToBuiltIn(entries, type, key)
  const changes = back.ok && JSON.stringify(entriesOf(back.entries, type, key)) !== JSON.stringify(rows)
  // A link scheme goes back to asking each time unless a built-in app of the browser's own comes before that row; any
  // other group with no built-in has nothing to go back to.
  const asks = type === 'link-scheme' && (firstBuiltIn === undefined || firstBuiltIn.id === askEachTimeId(key))
  const canGoBack = changes && (firstBuiltIn !== undefined || type === 'link-scheme')
  return {
    type,
    key,
    kind: kindOf(type, key),
    keepsDefault: DEFAULTED_TYPES.has(type),
    heading: rows[0]?.widget === undefined ? headingFor(type, key, modules) : `Widget on a new tab · ${rows[0].name}`,
    empty: rows.length === 0 && servedBy.length === 0,
    servedBy: servedBy.map(({ id, key: storedKey }) => ({ id, key: storedKey })),
    canGoBack,
    backWords: asks ? 'Ask each time' : 'Back to built-in',
    ...(type === 'network-node' ? { nodeKind: nodeKindOf(key, modules), ...moduleWordsOf(key, modules) } : {}),
    ...(type === 'name-resolution' && isEngineFirstNamespace(key) ? { engineFirst: true as const } : {}),
    ...(type === 'link-scheme' && claimed.has(key) ? { note: CLAIMED_SCHEME_NOTE } : {}),
    ...(type === 'link-scheme' ? { linkChoice: linkChoiceView(entries, key, revoked) } : {})
  }
}

/** The rows a private window leaves out (`leftOut` of the list reply), or nothing when it leaves none out. */
export function leftOutRows (entries: readonly IntegrationEntry[], modules: readonly ModuleFacts[], healthOf: (entry: IntegrationEntry) => IntegrationHealth): { readonly leftOut?: readonly PageRow[] } {
  return entries.length === 0 ? {} : { leftOut: pageList(entries, modules, healthOf).rows }
}

/** The rows of the registry in the order the page draws them, and the groups they fall into. A placeholder is none of them: it is a gap. */
export function pageList (
  all: readonly IntegrationEntry[],
  modules: readonly ModuleFacts[],
  healthOf: (entry: IntegrationEntry) => IntegrationHealth = defaultHealth,
  turnedOffOf: (entry: IntegrationEntry) => string | undefined = () => undefined,
  usesSource: UsesSource = { grantOf: () => undefined },
  tunnelKind?: string
): PageList {
  const entries = all.filter((entry) => entry.placeholder !== true)
  const defaultTunnel = tunnelKind === undefined ? undefined : defaultTunnelRow(entries, tunnelKind)?.id
  const seen = new Map<string, { type: IntegrationType, key: string }>()
  for (const entry of entries) seen.set(`${entry.type}\n${entry.key}`, { type: entry.type, key: entry.key })
  for (const type of INTEGRATION_TYPES) {
    for (const key of expectedKeys(type, modules)) seen.set(`${type}\n${key}`, { type, key })
  }
  const revoked = (entry: IntegrationEntry): boolean => turnedOffOf(entry) !== undefined
  const claimed = new Set(claimedSchemes(entries, turnedOffOf).map((claim) => claim.scheme))
  const servesScheme = servedBy(claimed)
  const groups = [...seen.values()].map(({ type, key }) => groupOf(entries, type, key, modules, revoked, claimed))
  const rows = groups.flatMap((group) => entriesOf(entries, group.type, group.key)).map((entry): PageRow => {
    // A built-in tunnel is as much in use as the default tunnel says; an installed one is as its own switch left it, so it keeps its own health.
    const state = shownTunnelState(entry, defaultTunnel)
    const health = healthOf(entry.builtIn ? { ...entry, state } : entry)
    const turnedOff = turnedOffOf(entry)
    const switchedOff = usesSource.browser?.switchedOff?.(entry) === true
    const note = entry.note ?? accountKeyWords(entry.declaration) ?? listPathWords(entry, () => usesSource.grantOf(entry))
    const facts = entry.builtIn ? undefined : loadFactsOf(entry)
    const rowNote = facts?.worded === true ? facts.note : undefined
    const code = standardCodeOf(entry)
    const module = moduleOfCode(code, modules)
    const search = searchFactsOf(entry, servesScheme)
    const uses = entry.type === 'extension' ? [] : usesFactsOf(entry, entries, usesSource.grantOf(entry), usesSource.browser).map((fact): PageUse => ({
      code: fact.code,
      optional: fact.optional,
      via: fact.via,
      answered: fact.answered,
      ...(fact.spared ? { spared: true as const } : {}),
      ...(fact.notAnswering === undefined ? {} : { notAnswering: fact.notAnswering.name })
    }))
    return {
      id: entry.id,
      key: entry.key,
      type: entry.type,
      name: listedName(entry, entries),
      builtIn: entry.builtIn,
      ...(entry.engine === true ? { engine: true as const } : {}),
      ...(entry.origin === undefined ? {} : { site: siteOf(entry.origin) }),
      ...(entry.declaration?.type === 'data-gathering' && entry.declaration.endpoint !== undefined && { endpoint: entry.declaration.endpoint }),
      ...(rowNote === undefined ? {} : { rowNote }),
      state,
      order: entry.order,
      isDefault: entry.isDefault === true,
      health: pageHealth(health),
      privateWindows: allowedInPrivateWindows(entry),
      ...(entry.widget === undefined ? {} : { widget: true as const }),
      ...(turnedOff === undefined ? {} : { turnedOff }),
      ...(switchedOff ? { switchedOff: true as const } : {}),
      ...(note === undefined ? {} : { note }),
      ...(entry.builtIn && entry.icon !== undefined ? { icon: entry.icon } : {}),
      ...(code === undefined ? {} : { code }),
      ...(module === undefined ? {} : { module }),
      ...(search === undefined ? {} : { search }),
      ...(uses.length === 0 ? {} : { uses })
    }
  })
  const gaps = all.filter((entry) => entry.placeholder === true).map((entry): PageGap => ({ id: entry.id, key: entry.key, order: entry.order, ...(entry.icon === undefined ? {} : { icon: entry.icon }) }))
  return { rows, groups: underTheirKinds(otherNamesLast(groups)), gaps }
}

/** The settings the list carries beside its rows, each only when this build has it: the Web3 Score mix, the AI agent switch and the browser's tunnel setting. */
export function listSettings (deps: { readonly scoreMix?: { readonly get: () => boolean }, readonly agentSwitch?: { readonly get: () => boolean }, readonly browserTunnel?: () => BrowserTunnelFacts }): Pick<PageList, 'scoreMix' | 'agentsOn' | 'browserTunnel'> {
  return {
    ...(deps.scoreMix === undefined ? {} : { scoreMix: deps.scoreMix.get() }),
    ...(deps.agentSwitch === undefined ? {} : { agentsOn: deps.agentSwitch.get() }),
    ...(deps.browserTunnel === undefined ? {} : { browserTunnel: deps.browserTunnel() })
  }
}
