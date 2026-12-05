// The groups of a code an installed integration uses, as its entry lets the person switch them. The rows are the ones the install question
// offered, read from the installed declaration against the standards the browser holds now, and a group is turned on only where an install
// of that declaration would still be allowed to offer it: the entry never grants more than the install question could have. A built-in came in through no install, so its uses are judged one by one.
import type { Principal } from '../../broker/policy/principal.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { Integration } from '../../contracts/index.js'
import type { GrantedUse } from '../../integrations/grant-record.js'
import { riskLevelOf } from '../consent/risk-scale.js'
import type { RiskLevel } from '../consent/risk-scale.js'
import { offered } from './code-grant-plan.js'
import { plannedUses } from './planned-uses.js'
import type { PlannedUse, StandardsRead } from './planned-uses.js'
import { judgeUses, refusedWholeWords } from './left-off-uses.js'
import { installReachRefusals } from './reach-checks.js'
import type { ReachView } from './reach-checks.js'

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
  /** The words of the rule that leaves the use off, when one does: the row is no switch, whatever the use does alone. */
  readonly leftOff?: string
}

/**
 * The groups of each code `declaration` uses that the entry lists, by code, with the groups `granted` marked on. An installed integration is judged as its install is: the uses a reach
 * rule leaves off (together with the uses beside them) are no switch whatever the record holds, so the person can take such a group away and never give it. A declaration the rules refuse whole
 * (a rule about a use it cannot do without) has no use an install would offer: every one is refused for the switch, the optional uses beside the one the rule is about among them, and a use no rule is about reads as refused with its integration. A built-in
 * row came in through no install (the built-in agent's uses are the answer to its first question), so each of its uses is judged alone.
 */
export function groupRowsOf (declaration: Integration, planned: readonly PlannedUse[], granted: readonly GrantedUse[], builtIn: boolean, view: ReachView): ReadonlyMap<string, readonly UseGroupRow[]> {
  const refusalsOf = (considered: readonly PlannedUse[]): ReturnType<typeof installReachRefusals> => installReachRefusals(declaration, considered, view)
  const judged = builtIn ? undefined : judgeUses(declaration, planned, refusalsOf)
  const refused = judged === undefined ? [] : judged.refusals.length > 0 ? refusedWholeWords(declaration, planned, judged.refusals, refusalsOf) : judged.leftOff
  const leftOff = new Map<string, string>(refused.map((left) => [left.code, left.words]))
  return new Map(planned.filter((use) => use.defined && use.groups.length > 0).map((use) => {
    // A use alone that an install would refuse cannot be turned on either.
    const words = leftOff.get(use.code)
    const reachable = words === undefined && installReachRefusals(declaration, [use], view).length === 0
    const held = granted.find((each) => each.code === use.code)?.groups ?? []
    const rows = use.groups.map((group): UseGroupRow => {
      const on = held.includes(group.id)
      return { id: group.id, words: group.words, risk: riskLevelOf(group.risk), required: !use.optional, on, switchable: use.optional && (on || reachable), ...(words === undefined ? {} : { leftOff: words }) }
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
  readonly view: ReachView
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
