// The groups of a code an installed integration uses, as its entry lets the person switch them. The rows are the ones the install question
// offered, read from the installed declaration against the standards the browser holds now, and a group is turned on only where an install
// of that declaration would still be allowed to offer it: the entry never grants more than the install question could have.
import type { Principal } from '../../broker/policy/principal.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { Integration } from '../../contracts/index.js'
import type { GrantedUse } from '../../integrations/grant-record.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { riskLevelOf } from '../consent/risk-scale.js'
import type { RiskLevel } from '../consent/risk-scale.js'
import { offered } from './code-grant-plan.js'
import { plannedUses } from './planned-uses.js'
import type { PlannedUse, StandardsRead } from './planned-uses.js'
import { installReachRefusals } from './reach-checks.js'

/** One group of a code the integration uses. */
export interface UseGroupRow {
  readonly id: string
  /** The module's own words for the group. */
  readonly words: string
  /** The level the install question draws the group at, before any softening for the offering site's score. */
  readonly risk: RiskLevel
  /** The integration cannot do without it: the use is not optional, so the row is a label. */
  readonly required: boolean
  readonly on: boolean
  /** The row is a switch. Not for a required group, nor for one that is off and whose use an install of this declaration would be refused now. */
  readonly switchable: boolean
}

/** The groups of each code `declaration` uses that the entry lists, by code, with the groups `granted` marked on. */
export function groupRowsOf (declaration: Integration, planned: readonly PlannedUse[], granted: readonly GrantedUse[], view: Pick<StandardRegistryView, 'lookup' | 'groupsFor'>): ReadonlyMap<string, readonly UseGroupRow[]> {
  return new Map(planned.filter((use) => use.defined && use.groups.length > 0).map((use) => {
    // The reach checks judge each use alone, so a use an install would refuse is the only one whose groups cannot be turned on.
    const reachable = installReachRefusals(declaration, [use], view).length === 0
    const held = granted.find((each) => each.code === use.code)?.groups ?? []
    const rows = use.groups.map((group): UseGroupRow => {
      const on = held.includes(group.id)
      return { id: group.id, words: group.words, risk: riskLevelOf(group.risk), required: !use.optional, on, switchable: use.optional && (on || reachable) }
    })
    return [use.code, rows]
  }))
}

/**
 * `granted` with `groups` the groups of `use`: those the module lists in its order, then any other the record held. A code the record held and the person switched
 * fully off stays, with no group, so that it reads as offered and switched off and never as a code that was never granted; a code the record never held stays out.
 */
export function withUseGroups (granted: readonly GrantedUse[], use: PlannedUse, groups: readonly string[]): readonly GrantedUse[] {
  const listed = use.groups.map((group) => group.id)
  const ordered = [...listed.filter((id) => groups.includes(id)), ...groups.filter((id) => !listed.includes(id))]
  const held = granted.some((each) => each.code === use.code)
  if (ordered.length === 0 && !held) return granted
  const next: GrantedUse = { code: use.code, groups: ordered }
  return held ? granted.map((each) => each.code === use.code ? next : each) : [...granted, next]
}

/** What the broker is told when the person switches one group. */
export interface UseGroupChange {
  readonly principal: Principal
  /** The site that offered the integration. */
  readonly origin: string
  readonly code: string
  readonly group: string
  readonly on: boolean
  /** The uses of the installed declaration as the install question offers them now: what the broker is told was offered. */
  readonly uses: readonly PlannedUse[]
}

/** What the entry's switches read of the browser and ask of it. */
export interface UseGroupSettings {
  /** The standards the reach checks read what the declaration provides against. */
  readonly view: Pick<StandardRegistryView, 'lookup' | 'groupsFor'>
  /** The uses of `declaration` as the install question would offer them now. */
  readonly plan: (declaration: Integration) => readonly PlannedUse[]
  /** Gives the integration the group, or takes it away, and nothing else it holds. Throws when the broker cannot. */
  readonly apply: (change: UseGroupChange) => void
}

/** The settings over the standards and the broker. The broker is read at each call, because it is published after the pages start. */
export function useGroupSettings (standards: StandardsRead, broker: () => { readonly use: Pick<BrokerUseMethods, 'grantPrincipal' | 'revokePrincipal'> } | undefined): UseGroupSettings {
  return {
    view: standards.view,
    plan: (declaration) => plannedUses(declaration, standards),
    apply: ({ principal, origin, code, group, on, uses }) => {
      const use = broker()?.use
      if (use === undefined) throw new Error('the broker has not started')
      if (on) use.grantPrincipal(principal, offered(uses, origin), { decision: 'remembered', groups: [{ code, groups: [group] }] }, { askedAtInstall: true })
      else use.revokePrincipal(principal, code, group)
    }
  }
}
