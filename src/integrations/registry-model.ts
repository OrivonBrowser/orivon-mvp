// The registry of a profile as plain data: the entries, how each type groups them, and the questions the router,
// the pages and the wallet ask of them. Every change is in registry-edit.ts and returns a new array.

import type { Integration, IntegrationType, IntegrationWidget, NameGateway, StandardCode } from '../contracts/index.js'
import type { LibraryRef } from './library-ref.js'
import type { Principal } from '../broker/policy/principal.js'

export const ENTRY_STATES = ['on', 'off', 'ask', 'idle'] as const
export type EntryState = typeof ENTRY_STATES[number]

/** Exclusive: one row is active. Ordered: rows are tried in the person's order. Additive: every row on is available. */
export type GroupKind = 'exclusive' | 'ordered' | 'additive'

export const GROUP_BY_TYPE: Readonly<Record<IntegrationType, GroupKind>> = {
  account: 'additive',
  crypto: 'exclusive',
  'address-list': 'additive',
  payment: 'additive',
  'network-node': 'ordered',
  tunnel: 'ordered',
  'name-resolution': 'ordered',
  'data-gathering': 'ordered',
  'web3-score': 'ordered',
  extension: 'additive',
  library: 'additive',
  standard: 'additive',
  catalogue: 'additive',
  dashboard: 'exclusive',
  search: 'additive',
  'link-scheme': 'exclusive',
  'ai-agent': 'exclusive',
  protocol: 'exclusive'
}

/** The key of a `dashboard` row that is a widget a site offers, not a dashboard: `widget:<id>`. Its group is additive, so adding one never changes which dashboard a new tab opens. */
export const WIDGET_KEY_PREFIX = 'widget:'

export const widgetKey = (widgetId: string): string => `${WIDGET_KEY_PREFIX}${widgetId}`

export const isWidgetKey = (key: string): boolean => key.startsWith(WIDGET_KEY_PREFIX)

/**
 * The key of a `dashboard` row that is the page its package shows at `orivon://integrations/GUI/<name>`, not a dashboard: `page:<declaration id>`. A declaration is added under it when its `entry`
 * is the file the manifest's `package.gui` names (`isPackagePage`). Its group is additive, so it is never the dashboard a new tab opens, and nothing that chooses a dashboard or gives it the
 * list of integrations reaches it.
 */
export const PAGE_KEY_PREFIX = 'page:'

export const pageKey = (declarationId: string): string => `${PAGE_KEY_PREFIX}${declarationId}`

export const isPageKey = (key: string): boolean => key.startsWith(PAGE_KEY_PREFIX)

/** Whether `declaration` is the page its package shows: a dashboard whose `entry` is the file `gui`, the manifest's `package.gui`, names. */
export const isPackagePage = (declaration: Integration, gui: string | undefined): boolean => declaration.type === 'dashboard' && gui !== undefined && declaration.entry === gui

/** Whether a row of the dashboard type is a dashboard the person can choose for a new tab: neither a widget a site offers nor the page of a package. */
export const isDashboardChoice = (row: Pick<IntegrationEntry, 'type' | 'key'>): boolean => row.type === 'dashboard' && !isWidgetKey(row.key) && !isPageKey(row.key)

/** How the rows of a type and key group: the type's group, except that a widget key and a page key of the dashboard type are additive. */
export function groupOf (type: IntegrationType, key: string): GroupKind {
  return type === 'dashboard' && (isWidgetKey(key) || isPageKey(key)) ? 'additive' : GROUP_BY_TYPE[type]
}

/** The states a row of each group may be in: only an exclusive group has an idle row, only an ordered one an asking row. */
export const STATES_BY_GROUP: Readonly<Record<GroupKind, readonly EntryState[]>> = {
  exclusive: ['on', 'idle', 'off'],
  ordered: ['on', 'ask', 'off'],
  additive: ['on', 'off']
}

/** The states a row of `type` and `key` may be in: its group's, without `ask` for a tunnel, which has nothing to ask about. */
export function statesOf (type: IntegrationType, key: string): readonly EntryState[] {
  const states = STATES_BY_GROUP[groupOf(type, key)]
  return type === 'tunnel' ? states.filter((state) => state !== 'ask') : states
}

/** What a row's `key` names, which is also what a group is keyed by. `type` is a type with one list: its key is its own name. */
export type EntryKeyKind = 'code' | 'namespace' | 'record-type' | 'scheme' | 'scope' | 'type'

export const KEY_KIND_BY_TYPE: Readonly<Record<IntegrationType, EntryKeyKind>> = {
  account: 'type',
  crypto: 'code',
  'address-list': 'code',
  payment: 'type',
  'network-node': 'code',
  tunnel: 'scope',
  'name-resolution': 'namespace',
  'data-gathering': 'record-type',
  'web3-score': 'type',
  extension: 'type',
  library: 'type',
  standard: 'type',
  catalogue: 'type',
  dashboard: 'type',
  search: 'type',
  'link-scheme': 'scheme',
  'ai-agent': 'type',
  protocol: 'scheme'
}

/**
 * The types whose rows are one list across their keys: the person orders the sources of every record type in one
 * table, so `order` counts over all the type's rows, and the rows of one key keep the relative order they have in it.
 * The protocol rows are one list too, so the person orders the schemes that share an identity (`claim-order.ts`).
 */
export const ONE_LIST_TYPES: ReadonlySet<IntegrationType> = new Set<IntegrationType>(['data-gathering', 'protocol'])

/** The types whose key keeps one default row: the list a site gets unless the person picks another. */
export const DEFAULTED_TYPES: ReadonlySet<IntegrationType> = new Set<IntegrationType>(['address-list', 'search'])

/** The key, and the scope, of a tunnel that applies to the whole browser. */
export const BROWSER_SCOPE = 'browser'

export type EntryScope = typeof BROWSER_SCOPE | { readonly origin: string }

/** A code a built-in answers with, and whether it can do without it. */
export interface EntryUse {
  readonly code: StandardCode
  readonly optional?: boolean
  /** The uses that name one family are met by that family answered whole, and the families are alternatives (`needed-uses.ts`). A use of no family is needed on its own. */
  readonly family?: string
}

/**
 * One row. A declaration that lists several codes, namespaces, record types or schemes has one row for each, all with
 * the same `id`, so a row is told apart by its `id` and its `key`. Everything that acts on an installed row reads
 * `declaration`, the snapshot pinned when the person accepted it, never the site's current manifest.
 */
export interface IntegrationEntry {
  /** `builtin:<name>`, `<origin>#<declarationId>`, or `chrome-extension://<id>` for an installed extension. */
  readonly id: string
  /** `integration:<origin>#<declarationId>`, or `chrome-extension://<id>` for an extension; an installed row, or a built-in that runs a bundle the browser ships. Any other built-in is called by the browser's own principals. */
  readonly principal?: Principal
  readonly type: IntegrationType
  /** The code, namespace, record type, scheme or tunnel scope the row answers, or the type's own name (`KEY_KIND_BY_TYPE`). */
  readonly key: string
  /** The site that offered it; an installed row only. */
  readonly origin?: string
  readonly builtIn: boolean
  /** What the person reads. For an installed row it is the declaration's, which the site chose. */
  readonly name: string
  readonly scope: EntryScope
  readonly state: EntryState
  /** The row's place among the rows of its type and key, from 0; among all the rows of its type for a one-list type (`ONE_LIST_TYPES`). */
  readonly order: number
  /** Set on exactly one row of a key whose type keeps a default (`DEFAULTED_TYPES`). */
  readonly isDefault?: boolean
  /** The person's answer to 'Allow in private windows'; unset, `allowedInPrivateWindows` gives the default. */
  readonly privateWindows?: boolean
  /**
   * A built-in row that holds a place in a one-list type and gathers nothing: the stand-in for a record type no source
   * gathers yet. It is never on, a source of the same key lands right after it, and it stays in the list for good.
   */
  readonly placeholder?: true
  /** Set on the row that stands for the browser's own engine in a group of name resolvers (`ENGINE_NAME`): it has no provider and no publisher, cannot be removed, and answers every name no row above it did. */
  readonly engine?: true
  /**
   * Set on an installed resolver row of a group whose namespace the internet's DNS answers, once the browser moved it below the engine row or the
   * person moved it above: the move at start (`settleEngineFirst`) is made once, so the person's place for the row is never taken back.
   */
  readonly enginePlaced?: true
  /** SHA-256 of the pinned declaration; an installed row, or a built-in that runs a bundle the browser ships. */
  readonly declarationHash?: string
  /** The hash the browser's build pinned the files of a built-in that runs a bundle of its own under; an installed row's bundle is in its grant record (`IntegrationGrant.bundleHash`). */
  readonly bundleHash?: string
  /** The site and the file's SHA-256 of an extension a Web3site carries, which the revocation list names it by; an extension row only. */
  readonly carrier?: { readonly origin: string, readonly hash: string }
  readonly declaration?: Integration
  /** The widget a row of a widget key shows, as the site declared it when the person added it. Such a row has no declaration and no principal: the widget runs as its site. */
  readonly widget?: IntegrationWidget
  /** What a built-in provides and uses; an installed row's come from its declaration (`dependency-graph.ts`), and an extension row states its own uses. */
  readonly provides?: readonly StandardCode[]
  readonly uses?: readonly EntryUse[]
  /** The web hosts a built-in name resolver lists as serving its names, as an installed one's declaration does (`NameGateway`); in force while the row is on, with no grant to ask. */
  readonly gateways?: readonly NameGateway[]
  /** The shared library a built-in `library` row states. */
  readonly library?: LibraryRef
  /** A few words on the list row: the node a built-in works through, the kind of keys an Account holds, the path an Address list derives. */
  readonly note?: string
  /** The id of the mark a built-in shows beside its name: a file the build bundles, never a path or an address. An installed row has none, so a site cannot show another's mark. */
  readonly icon?: string
  /** The id of the provider the browser runs for a built-in row, which answers for it and under which its connection level is read. Only a built-in the browser answers itself names one; every other row's provider is found by its principal or id. */
  readonly provider?: string
  /** The part of the load order a built-in row of data gathering joins (`LoadRowDeclaration.place`), which a new row lands by; an installed row's comes from its declaration (`placeOf`). */
  readonly place?: 'early' | 'late'
  readonly installedAt: number
}

/** A row by its id and its key. */
export interface EntryRef {
  readonly id: string
  readonly key: string
}

export function findEntry (entries: readonly IntegrationEntry[], ref: EntryRef): IntegrationEntry | undefined {
  return entries.find((entry) => entry.id === ref.id && entry.key === ref.key)
}

/** The rows of one type and key, in the person's order. */
export function entriesOf (entries: readonly IntegrationEntry[], type: IntegrationType, key: string): IntegrationEntry[] {
  return entries.filter((entry) => entry.type === type && entry.key === key).sort((a, b) => a.order - b.order)
}

/** What the engine row of a group of name resolvers is called. */
export const ENGINE_NAME = 'Orivon'

/** The key of the group of name resolvers that stands for every top-level domain no other group claims; the page calls it "Every other name". */
export const OTHER_NAMES_KEY = '*'

/** `builtin:chromium-<label>` for the group of `.<label>`, `builtin:chromium` for `*`: the id of the engine row of a group of name resolvers. The id is saved with the profile's order and settings and is never shown, so it is not the row's name (`ENGINE_NAME`). */
export function engineRowId (key: string): string {
  return key === OTHER_NAMES_KEY ? 'builtin:chromium' : `builtin:chromium-${key.replace(/^\./, '').toLowerCase()}`
}

/** Whether the row stands for the browser's own engine in its group (`IntegrationEntry.engine`), which no integration is. */
export const isEngineRow = (row: Pick<IntegrationEntry, 'engine'>): boolean => row.engine === true

/** The mode the address bar searches a search row in: the one its declaration names, and `web2` for a row that names none, the browser's own or a site's alike. */
export function searchModeOf (row: Pick<IntegrationEntry, 'type' | 'declaration'>): 'web3' | 'web2' | undefined {
  if (row.type !== 'search') return undefined
  return row.declaration?.type === 'search' && row.declaration.mode === 'web3' ? 'web3' : 'web2'
}

/** Every row of a type in the person's order: for a one-list type (`ONE_LIST_TYPES`) the whole list, across its keys. */
export function entriesOfType (entries: readonly IntegrationEntry[], type: IntegrationType): IntegrationEntry[] {
  return entries.filter((entry) => entry.type === type).sort((a, b) => a.order - b.order)
}

/**
 * The rows a call for a key walks, in order. An exclusive group offers its one active row, an ordered one every row
 * that is on or asks (the caller checks which), an additive one every row that is on.
 */
export function providersFor (entries: readonly IntegrationEntry[], type: IntegrationType, key: string): IntegrationEntry[] {
  const asks = GROUP_BY_TYPE[type] === 'ordered'
  return entriesOf(entries, type, key).filter((entry) => entry.state === 'on' || (asks && entry.state === 'ask'))
}

/** The row that answers first: an exclusive group's active row, else the first row that is on. */
export function activeFor (entries: readonly IntegrationEntry[], type: IntegrationType, key: string): IntegrationEntry | undefined {
  return providersFor(entries, type, key).find((entry) => entry.state === 'on')
}

/** The default row of a key, when its type keeps one and the row is on. */
export function defaultFor (entries: readonly IntegrationEntry[], type: IntegrationType, key: string): IntegrationEntry | undefined {
  return entriesOf(entries, type, key).find((entry) => entry.isDefault === true && entry.state === 'on')
}

/** What the id of the built-in row that sends a link scheme's links straight to the system's app starts with; `main/integrations/builtins/link-schemes.ts` spells the rest. */
export const SYSTEM_LINK_ROW_PREFIX = 'builtin:system-'

/** Whether a private window runs the row: the person's answer, else the default (a built-in does, apart from an Account, an AI agent and the row that sends links to the system's app, and an installed row, a folder loaded for testing among them, does not, apart from a tunnel, which carries nothing until it is chosen; a payment never does). */
export function allowedInPrivateWindows (entry: IntegrationEntry): boolean {
  if (entry.type === 'payment') return false
  const toSystem = entry.type === 'link-scheme' && entry.id.startsWith(SYSTEM_LINK_ROW_PREFIX)
  return entry.privateWindows ?? (entry.type === 'tunnel' || (entry.builtIn && entry.type !== 'account' && entry.type !== 'ai-agent' && !toSystem))
}

/**
 * Whether a row lets its integration's host run: any row that is not off does, except that an AI agent runs only while it is the
 * one in use and the person has AI agents switched on (Settings), since only the chosen agent is ever asked for anything and an idle
 * one would hold the person's data for nothing. The one rule every place that starts, keeps or answers for a host asks.
 */
export function runsHost (row: Pick<IntegrationEntry, 'type' | 'state'>, agentsOn: boolean): boolean {
  if (row.state === 'off') return false
  return row.type !== 'ai-agent' || (row.state === 'on' && agentsOn)
}

/** The AI agent in use: the one whose row is on and runs a host (an installed agent, or the built-in one), while AI agents are switched on. A row is never the agent in use merely because it exists. */
export function agentInUse<T extends Pick<IntegrationEntry, 'type' | 'state' | 'principal'>> (rows: readonly T[], agentsOn: boolean): T | undefined {
  return rows.find((row) => row.type === 'ai-agent' && row.principal !== undefined && runsHost(row, agentsOn))
}

/** The keys an installed declaration's rows may have: those it lists (`keysOf`), and for a dashboard the key of a package's page. */
export const fitsDeclaration = (declaration: Integration, key: string): boolean => keysOf(declaration).includes(key) || (declaration.type === 'dashboard' && key === pageKey(declaration.id))

/** The keys a declaration is installed under from a site whose manifest names the page `gui`: the page's own key for the package's page, else `keysOf`. */
export const rowKeysOf = (declaration: Integration, gui: string | undefined): readonly string[] => isPackagePage(declaration, gui) ? [pageKey(declaration.id)] : keysOf(declaration)

/** The keys a declaration is installed under: one row for each code, namespace, record type or scheme it lists. */
export function keysOf (declaration: Integration): readonly string[] {
  switch (declaration.type) {
    case 'crypto': case 'address-list': case 'network-node': return declaration.codes
    case 'name-resolution': return declaration.namespaces
    case 'data-gathering': return declaration.records
    case 'link-scheme': case 'protocol': return declaration.schemes
    case 'tunnel': return [BROWSER_SCOPE]
    default: return [declaration.type]
  }
}

/** The scope a key means for a tunnel: the whole browser, or one site. */
export function scopeOfKey (key: string): EntryScope {
  return key === BROWSER_SCOPE ? BROWSER_SCOPE : { origin: key }
}
