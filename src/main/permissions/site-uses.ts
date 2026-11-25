// What the site-info popover says a site borrows from the browser: one row for each group of a standard code the site holds,
// and the choices the browser makes for the site that are not switches (its tunnel). Pure: the registry and the providers are
// read through the `UseFactsOf` handed in, so the rows read the same for any set of grants.

import type { CodeGrant, CodeGrantDuration } from '../../broker/grants/code-grant-storage.js'
import type { Integration, IntegrationWidget } from '../../contracts/index.js'
import { providesOf } from '../../integrations/dependency-graph.js'
import { CHOICE_ROW_ID_PREFIX } from '../../loader/manifest/integrations.js'
import type { ExtensionSource } from '../extensions/registry.js'
import { codeFactsOf } from '../consent/code-grant-facts.js'
import type { CodeIcon } from '../consent/code-grant-words.js'
import { riskLevelOf } from '../consent/risk-scale.js'
import type { RiskLevel } from '../consent/risk-scale.js'
import { useGroupWords } from '../consent/use-group-words.js'
import { widgetKey } from '../../integrations/registry-model.js'
import { registryIdOf } from '../integrations/cycle-check.js'
import { WIDGET_WORDS, typeWords } from '../integrations/install-refusals.js'
import { UNDESCRIBED_CODE_RISK } from '../../standards/risk-table.js'
import type { BudgetRow } from '../standards/budget-rows.js'
import type { StandardsService } from '../standards/standards-service.js'

/** A standard code group a site holds, as the Uses page draws it. */
export interface CodeUseRow {
  readonly code: string
  readonly group: string
  readonly icon: CodeIcon
  /** The module and the group: "Ethereum network (read)". */
  readonly words: string
  /** The level the question drew the group at, before any softening for the site's score; the row says it only for high and severe. */
  readonly risk: RiskLevel
  /** What the group lets the site do, in the plain words of the question that granted it; absent when this browser no longer describes the group. */
  readonly detail?: string
  /** The code as the site asked for it, drawn small under the words. */
  readonly tag: string
  /** Who would answer it now: "Helios (this computer)", or that nothing does. */
  readonly provider: string
  readonly duration: CodeGrantDuration
  /** For a group the module meters: the day's use against the daily budget, in the words the settings rows use, and the bounds a new budget has. Absent for any other group, and on a row the person switched off in this popover. */
  readonly budget?: BudgetRow
  /** False for a row the person switched off in this popover: it stays in the list until the popover closes, so the switch can be put back. */
  readonly on: boolean
  /** Present when the person switched off the standard that defines the code in Settings: the grant is held and serves nothing until it is switched on. */
  readonly standardOff?: true
}

/** A choice the browser makes for a site that has one answer rather than a switch each: the page that changes it. */
export interface ExclusiveRow {
  readonly id: 'tunnel'
  readonly label: string
  readonly value: string
  readonly page: 'tunnels'
}

/** An integration or a widget the site's manifest declares that the browser does not have yet, as the Uses page offers it under 'Brings its own'. */
export interface BringsRow {
  /** The declaration's id, which the install is asked for; `widget:<id>` for a widget. */
  readonly id: string
  /** The name the site gave it. */
  readonly name: string
  /** The type in the words a person reads: "Web3 Score", or "Widget". */
  readonly typeWords: string
  /** False in a private window: the row is listed and cannot be added there. False on a row that is added already. */
  readonly addable: boolean
  /** Set when the integration is in the browser already, however it got there: the row reads Added and leads to its card. */
  readonly added?: true
  /** Present when a record this version of Orivon cannot read holds the integration: why it does not run for the site, and the way out, in words. */
  readonly held?: string
  /** True for a widget, which is a page of the site and not an integration: the main page counts it apart. */
  readonly widget?: true
  /** Present when the site lets the person run it for that site alone with no install: the first code it provides, which the row names. */
  readonly onTheFly?: {
    readonly code: string
    /** The label of the account the person let it use ("Account (specific)"), present while the grant stands. */
    readonly account?: string
  }
}

/** What the registry and the provider table say of one group of a code: undefined for a code or group no module describes. */
export type UseFactsOf = (code: string, group: string) => { readonly title: string, readonly icon: CodeIcon, readonly detail: string, readonly risk: RiskLevel, readonly provider: string | undefined } | undefined

/** The tunnel choice `chosenRowsFor` needs: the same fields as `SiteTunnel`, which this file does not import. */
export interface TunnelChoice {
  readonly via: 'nym' | 'socks5' | 'integration' | null
  readonly following: boolean
  readonly fixed?: 'temporary' | 'opened'
  /** The tunnel integration that is active, whose name the Uses page reads when the site goes through it. */
  readonly integration?: { readonly name: string }
}

const NO_PROVIDER = 'No provider yet'
const UNDESCRIBED = 'A standard this browser does not describe'
/** What nothing is known of is shown at the middle of the scale, as the question shows it. */
const UNDESCRIBED_RISK: RiskLevel = riskLevelOf(UNDESCRIBED_CODE_RISK)
const TUNNEL_NAMES = { nym: 'Nym', socks5: 'Your proxy' } as const

/** The facts of a group for `origin`: who answers it is read as the router reads it for that site, so the integration the site runs for itself alone is named while it answers. */
export function useFactsOf (standards: Pick<StandardsService, 'view' | 'providers' | 'connectionLevels'>, origin?: string): UseFactsOf {
  const facts = codeFactsOf(standards, undefined, origin)
  return (code, group) => {
    const described = standards.view.describe(code)
    const entry = facts(code)
    const found = described?.groups.find((candidate) => candidate.id === group)
    if (entry === undefined || found === undefined) return undefined
    const answering = entry.answeredBy[group]
    return { title: entry.title, icon: entry.icon, detail: found.words, risk: riskLevelOf(found.risk), provider: answering === undefined ? undefined : `${answering.name} (${answering.where})` }
  }
}

/** The source that answered the site's last call of a group, when a provider of the browser noted it: the person is told, the page never is. */
export type ServedByOf = (code: string, group: string) => string | undefined

/** The budget of the metered group a grant gives, by the code and group it was given under; undefined for a group no module meters. */
export type BudgetOf = (code: string, group: string) => BudgetRow | undefined

function rowOf (grant: CodeGrant, factsOf: UseFactsOf, servedBy: ServedByOf, budgetOf: BudgetOf, standardOff: boolean): CodeUseRow {
  const facts = factsOf(grant.code, grant.group)
  const budget = budgetOf(grant.code, grant.group)
  const base = { code: grant.code, group: grant.group, tag: grant.code, duration: grant.duration, ...(budget === undefined ? {} : { budget }), on: true, ...(standardOff ? { standardOff: true as const } : {}) }
  if (facts === undefined) return { ...base, icon: 'code-network', words: UNDESCRIBED, risk: UNDESCRIBED_RISK, provider: NO_PROVIDER }
  const served = servedBy(grant.code, grant.group)
  const provider = facts.provider ?? NO_PROVIDER
  return { ...base, icon: facts.icon, words: useGroupWords(facts.title, grant.group), detail: facts.detail, risk: facts.risk, provider: served === undefined ? provider : `${provider}, last answered by ${served}` }
}

const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0
const byCodeThenGroup = (a: CodeUseRow, b: CodeUseRow): number => compare(a.code, b.code) || compare(a.group, b.group)

/** One row for each group the site holds, by code and then group; `standardOff` says which codes the person switched off the standard of. */
export function codeUseRows (grants: readonly CodeGrant[], factsOf: UseFactsOf, servedBy: ServedByOf = () => undefined, budgetOf: BudgetOf = () => undefined, standardOff: (code: string) => boolean = () => false): readonly CodeUseRow[] {
  return grants.map((grant) => rowOf(grant, factsOf, servedBy, budgetOf, standardOff(grant.code))).sort(byCodeThenGroup)
}

/** The rows the person switched off while this popover has been open, which are no longer grants. */
export interface SwitchedOffUses {
  /** Remembers a row that was switched off, as it was drawn, less its budget: nothing counts against a grant that was taken back. */
  off (row: CodeUseRow): void
  /** Forgets it: the row was switched back on. */
  on (code: string, group: string): void
  has (code: string, group: string): boolean
  /** `granted` with the rows switched off added back, off. A row the site was granted again meanwhile is the grant's and is forgotten here. */
  merge (granted: readonly CodeUseRow[]): readonly CodeUseRow[]
}

const keyOf = (code: string, group: string): string => `${code}\n${group}`

export function switchedOffUses (): SwitchedOffUses {
  const held = new Map<string, CodeUseRow>()
  return {
    off: ({ budget: _counted, ...row }) => { held.set(keyOf(row.code, row.group), { ...row, on: false }) },
    on: (code, group) => { held.delete(keyOf(code, group)) },
    has: (code, group) => held.has(keyOf(code, group)),
    merge (granted) {
      for (const row of granted) held.delete(keyOf(row.code, row.group))
      return held.size === 0 ? granted : [...granted, ...held.values()].sort(byCodeThenGroup)
    }
  }
}

/** The choices of the browser for this site that the Uses page lists beside its switches. `held` is a private window kept to Nym. */
export function chosenRowsFor (tunnel: TunnelChoice | undefined, held: boolean): readonly ExclusiveRow[] {
  if (tunnel === undefined) return []
  const name = tunnel.via === null ? 'None' : tunnel.via === 'integration' ? tunnel.integration?.name ?? 'The tunnel you installed' : TUNNEL_NAMES[tunnel.via]
  const note = held ? ' (this private window)' : tunnel.fixed !== undefined ? ' (set by the app that opened it)' : tunnel.following ? ' (browser default)' : ''
  return [{ id: 'tunnel', label: 'Tunnel', value: `${name}${note}`, page: 'tunnels' }]
}

/**
 * The registry ids (`<origin>#<id>`) of the declarations of `origin` that an installed extension came from. An extension has no row under
 * `<origin>#<id>` among the integrations, so a declaration of one is told from the extension registry, and is not offered again once it is added.
 */
export function carriedIds (origin: string, sources: readonly ExtensionSource[]): readonly string[] {
  return sources.flatMap((source) => source.kind === 'site' && source.origin === origin ? [`${origin}#${source.declarationId}`] : [])
}

/**
 * What the site brings: each declaration of its manifest, once, in the order the manifest lists them. `installed` holds the registry ids
 * (`<origin>#<id>`); a declaration among them is a row marked `added`, which has no button and no words of its own. A declaration the
 * browser cannot add yet is listed all the same; the install says why when the person presses Add to browser.
 * The widgets the manifest lists follow the integrations, each once, marked `added` the same way (`<origin>#widget:<id>`).
 * `accountOf` is the label of the account a declaration's integration was let use, when it was; `heldOf` the words saying why a record this version cannot read holds it, when one does.
 */
export function bringsRows (origin: string, declared: readonly Integration[] | undefined, installed: ReadonlySet<string>, addable: boolean, widgets?: readonly IntegrationWidget[], accountOf: (declarationId: string) => string | undefined = () => undefined, heldOf: (declarationId: string) => string | undefined = () => undefined): readonly BringsRow[] {
  const seen = new Set<string>()
  const rows: BringsRow[] = []
  for (const declaration of declared ?? []) {
    // A pinned manifest keeps an entry that a fresh read skips, and an install skips it too, so it is not offered.
    if (declaration.type === 'link-scheme' && declaration.id.startsWith(CHOICE_ROW_ID_PREFIX)) continue
    if (seen.has(declaration.id)) continue
    seen.add(declaration.id)
    if (installed.has(registryIdOf(origin, declaration))) {
      rows.push({ id: declaration.id, name: declaration.name, typeWords: typeWords(declaration.type), addable: false, added: true })
      continue
    }
    const code = declaration.onTheFly === true ? providesOf(declaration)[0] : undefined
    const account = code === undefined ? undefined : accountOf(declaration.id)
    // Only what the site runs on the fly is held back by a record: any other row is added to the browser, and the install says what holds it.
    const held = code === undefined ? undefined : heldOf(declaration.id)
    rows.push({ id: declaration.id, name: declaration.name, typeWords: typeWords(declaration.type), addable, ...(held === undefined ? {} : { held }), ...(code === undefined ? {} : { onTheFly: { code, ...(account === undefined ? {} : { account }) } }) })
  }
  for (const widget of widgets ?? []) {
    const id = widgetKey(widget.id)
    if (seen.has(id)) continue
    seen.add(id)
    const added = installed.has(`${origin}#${id}`)
    rows.push({ id, name: widget.name, typeWords: WIDGET_WORDS, addable: addable && !added, ...(added ? { added: true as const } : {}), widget: true })
  }
  return rows
}
