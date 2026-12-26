// What the site-info popover says a site borrows from the browser: one row for each group of a standard code the site holds,
// and the choices the browser makes for the site that are not switches (its tunnel). Pure: the registry and the providers are
// read through the `UseFactsOf` handed in, so the rows read the same for any set of grants.

import type { CodeGrant, CodeGrantDuration, DailyBudget, ThroughBudget } from '../../broker/grants/code-grant-storage.js'
import type { Integration, IntegrationWidget } from '../../contracts/index.js'
import { providesOf } from '../../integrations/dependency-graph.js'
import { CHOICE_ROW_ID_PREFIX } from '../../loader/manifest/integrations.js'
import type { ExtensionSource } from '../extensions/registry.js'
import { codeFactsOf } from '../consent/code-grant-facts.js'
import { coverDetail, coverTag } from '../consent/code-grant-words.js'
import type { CodeIcon } from '../consent/code-grant-words.js'
import { pairsOf } from '../consent/code-row-pairs.js'
import type { CodeGroupPair } from '../consent/code-row-pairs.js'
import { RISK_ORDER, riskLevelOf } from '../consent/risk-scale.js'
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
  /** What the group lets the site do, in the plain words of the question that granted it; absent when this browser no longer describes the group. On a folded row (`also`), it begins with the codes the row covers and ends with what each learns. */
  readonly detail?: string
  /** What the answering side learns from a call of the group, as the question said it; absent when this browser no longer describes the group, and on a folded row, whose `detail` lists the lines of every part. */
  readonly learns?: string
  /** The other groups of other codes the row stands for, set when held rows that say the same thing were folded into this one (`foldUseRows`): its switch decides every one of them. */
  readonly also?: readonly CodeGroupPair[]
  /** The code as the site asked for it, drawn small under the words; on a folded row the first code and how many more it covers. */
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
export type UseFactsOf = (code: string, group: string) => { readonly title: string, readonly icon: CodeIcon, readonly detail: string, readonly learns: string, readonly risk: RiskLevel, readonly provider: string | undefined } | undefined

/** The tunnel choice `chosenRowsFor` needs: the same fields as `SiteTunnel`, which this file does not import. */
export interface TunnelChoice {
  readonly via: string | null
  readonly following: boolean
  readonly fixed?: 'temporary' | 'opened'
  /** The tunnels the popup lists, whose names the Uses page reads. */
  readonly tunnels: ReadonlyArray<{ readonly key: string, readonly name: string }>
}

const NO_PROVIDER = 'No provider yet'
const UNDESCRIBED = 'A standard this browser does not describe'
/** What nothing is known of is shown at the middle of the scale, as the question shows it. */
const UNDESCRIBED_RISK: RiskLevel = riskLevelOf(UNDESCRIBED_CODE_RISK)

/** The facts of a group for `origin`: who answers it is read as the router reads it for that site, so the integration the site runs for itself alone is named while it answers. */
export function useFactsOf (standards: Pick<StandardsService, 'view' | 'providers' | 'connectionLevels'>, origin?: string): UseFactsOf {
  const facts = codeFactsOf(standards, undefined, origin)
  return (code, group) => {
    const described = standards.view.describe(code)
    const entry = facts(code)
    const found = described?.groups.find((candidate) => candidate.id === group)
    if (entry === undefined || found === undefined) return undefined
    const answering = entry.answeredBy[group]
    return { title: entry.title, icon: entry.icon, detail: found.words, learns: found.learns, risk: riskLevelOf(found.risk), provider: answering === undefined ? undefined : `${answering.name} (${answering.where})` }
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
  return { ...base, icon: facts.icon, words: useGroupWords(facts.title, grant.group), detail: facts.detail, learns: facts.learns, risk: facts.risk, provider: served === undefined ? provider : `${provider}, last answered by ${served}` }
}

const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0
const byCodeThenGroup = (a: CodeUseRow, b: CodeUseRow): number => compare(a.code, b.code) || compare(a.group, b.group)

/** One row for each group the site holds, by code and then group; `standardOff` says which codes the person switched off the standard of. */
export function codeUseRows (grants: readonly CodeGrant[], factsOf: UseFactsOf, servedBy: ServedByOf = () => undefined, budgetOf: BudgetOf = () => undefined, standardOff: (code: string) => boolean = () => false): readonly CodeUseRow[] {
  return grants.map((grant) => rowOf(grant, factsOf, servedBy, budgetOf, standardOff(grant.code))).sort(byCodeThenGroup)
}

/** What two held rows must share to be one: the icon, the words, what the group lets the site do, who answers it, how long it lasts and whether its standard is on. A row with a limit of its own, and one this browser does not describe, share it with none. */
function sameKey (row: CodeUseRow): string | undefined {
  if (row.budget !== undefined || row.detail === undefined || row.learns === undefined || !row.on) return undefined
  return JSON.stringify([row.icon, row.words, row.detail, row.provider, row.duration, row.standardOff === true])
}

interface FoldedUse {
  readonly row: CodeUseRow
  readonly key: string | undefined
  /** The row's detail as one group says it, before the codes and what each learns are added. */
  readonly detail: string
  /** What each code the row covers learns, each distinct line once, in the order of the codes. */
  readonly learns: readonly string[]
}

/**
 * Folds held rows that tell the person the same thing into one, as the question folded them when it granted them (`../consent/code-grant-words.ts`): a row
 * joins an earlier row of another code when the icon, the words, what the group lets the site do, who answers it and how long it lasts match. The folded row
 * is the earlier one, shown at the highest level of its parts, its tag the first code and how many more it covers, and its detail names every code and
 * lists each distinct line of what they learn once, in the order of the codes. A row whose groups differ in what is held never folds (a limit of its own,
 * a group given only this time against one kept, a standard switched off in Settings against one on), and two groups of one code never do.
 */
export function foldUseRows (rows: readonly CodeUseRow[]): readonly CodeUseRow[] {
  const folded: FoldedUse[] = []
  for (const row of rows) {
    const key = sameKey(row)
    const at = key === undefined ? -1 : folded.findIndex((held) => held.key === key && pairsOf(held.row).every((pair) => pair.code !== row.code))
    const held = folded[at]
    if (held === undefined) {
      folded.push({ row, key, detail: row.detail ?? '', learns: row.learns === undefined ? [] : [row.learns] })
      continue
    }
    const pairs = [...pairsOf(held.row), { code: row.code, group: row.group }]
    const learns = [...new Set([...held.learns, ...row.learns === undefined ? [] : [row.learns]])]
    const { learns: _own, ...first } = held.row
    const codes = pairs.map((pair) => pair.code)
    folded[at] = {
      ...held,
      row: { ...first, also: pairs.slice(1), tag: coverTag(codes), risk: RISK_ORDER[row.risk] > RISK_ORDER[held.row.risk] ? row.risk : held.row.risk, detail: coverDetail(codes, held.detail, learns) },
      learns
    }
  }
  return folded.map((entry) => entry.row)
}

/** The limits a grant of one group holds, which taking it back forgets: its own for the day, and a site's through integrations. */
export interface GroupFigures {
  readonly dailyBudget?: DailyBudget
  readonly through?: readonly ThroughBudget[]
}

/** The rows the person switched off while this popover has been open, which are no longer grants. */
export interface SwitchedOffUses {
  /** Remembers a row that was switched off, as it was drawn, less its budget: nothing counts against a grant that was taken back. A folded row is remembered whole, so switching it back on gives back every group it covered. */
  off (row: CodeUseRow, figures?: ReadonlyArray<GroupFigures & { readonly code: string, readonly group: string }>): void
  /** The limits the grant of the group had when it was switched off, for the switch back on. */
  figuresOf (code: string, group: string): GroupFigures | undefined
  /** Forgets the row that covers the group: it was switched back on. */
  on (code: string, group: string): void
  /** Whether a row switched off here covers the group. */
  has (code: string, group: string): boolean
  /** The row switched off here that covers the group, as it was drawn. */
  covering (code: string, group: string): CodeUseRow | undefined
  /** `granted` with the rows switched off added back, off. A row of which the site was granted any group again meanwhile is the grant's and is forgotten here. */
  merge (granted: readonly CodeUseRow[]): readonly CodeUseRow[]
}

const keyOf = (code: string, group: string): string => `${code}\n${group}`

export function switchedOffUses (): SwitchedOffUses {
  const held = new Map<string, CodeUseRow>()
  const covers = (row: CodeUseRow, code: string, group: string): boolean => pairsOf(row).some((pair) => pair.code === code && pair.group === group)
  const covering = (code: string, group: string): CodeUseRow | undefined => [...held.values()].find((row) => covers(row, code, group))
  const kept = new Map<string, GroupFigures>()
  return {
    off: ({ budget: _counted, ...row }, figures = []) => {
      held.set(keyOf(row.code, row.group), { ...row, on: false })
      for (const { code, group, ...limits } of figures) kept.set(keyOf(code, group), limits)
    },
    figuresOf: (code, group) => kept.get(keyOf(code, group)),
    on: (code, group) => {
      const row = covering(code, group)
      if (row !== undefined) held.delete(keyOf(row.code, row.group))
    },
    has: (code, group) => covering(code, group) !== undefined,
    covering,
    merge (granted) {
      const given = new Set(granted.flatMap((row) => pairsOf(row).map((pair) => keyOf(pair.code, pair.group))))
      for (const [key, row] of held) if (pairsOf(row).some((pair) => given.has(keyOf(pair.code, pair.group)))) held.delete(key)
      return held.size === 0 ? granted : [...granted, ...held.values()].sort(byCodeThenGroup)
    }
  }
}

/** The choices of the browser for this site that the Uses page lists beside its switches. `held` is a private window kept to one tunnel. */
export function chosenRowsFor (tunnel: TunnelChoice | undefined, held: boolean): readonly ExclusiveRow[] {
  if (tunnel === undefined) return []
  const name = tunnel.via === null ? 'None' : tunnel.tunnels.find((view) => view.key === tunnel.via)?.name ?? 'The tunnel chosen for it'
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
