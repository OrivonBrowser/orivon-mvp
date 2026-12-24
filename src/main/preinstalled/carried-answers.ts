// What the person's record says of the uses of a package a build's update moves. The update is answered with nobody there, so of a use the held
// declaration already named, the same code or the same but for its version, it gives no group that was there and the record lacks: what the
// person turned off, or never had on, stays off. A use the held declaration did not name, and a group no version it named had, is new, and is answered as drawn.
import { formatStandardCode, parseStandardCode } from '../../broker/policy/standard-code.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { Integration, StandardCode } from '../../contracts/index.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { GroupBudget, ItemAnswer } from '../integrations/install-prompt.js'
import { plannedUses } from '../integrations/planned-uses.js'
import type { StandardsRead } from '../integrations/planned-uses.js'
import type { UpdatePlan } from '../integrations/update-plan.js'

const unversioned = (code: StandardCode): string => {
  const parsed = parseStandardCode(code)
  return parsed === null ? code : formatStandardCode({ ...parsed, major: 0, minor: 0 })
}

/** The codes `held` names that stand for `code`: itself, or else the others of it under another version. */
function namedAs (held: Integration, code: StandardCode): readonly StandardCode[] {
  const codes = (held.uses ?? []).map((use) => use.code)
  return codes.includes(code) ? [code] : codes.filter((each) => unversioned(each) === unversioned(code))
}

const groupsHeld = (record: IntegrationGrant | undefined, codes: readonly StandardCode[]): ReadonlySet<string> =>
  new Set((record?.uses ?? []).flatMap((use) => codes.includes(use.code) ? use.groups : []))

/**
 * Whether a group of a use the held declaration named as `named` was left off: the held version had it and the record lacks it. A use with nothing on is off as a whole, its new groups too,
 * and so is every group the record lacks when this build has no definition of the held version to say which it had.
 */
function leftOff (held: Integration, named: readonly StandardCode[], record: IntegrationGrant | undefined, standards: StandardsRead): (group: string) => boolean {
  const on = groupsHeld(record, named)
  const before = plannedUses(held, standards).filter((use) => named.includes(use.code))
  const had = on.size > 0 && before.every((use) => use.defined) ? new Set(before.flatMap((use) => use.groups.map((group) => group.id))) : undefined
  return (group) => !on.has(group) && (had === undefined || had.has(group))
}

/**
 * The first use `next` cannot do without that the update would ask about and the record holds only a part of, or undefined. A required use is a
 * label nobody can switch, so a record that holds less of one is none the person could have made, and such a package is not moved.
 */
export function requiredUseLeftOff (held: Integration, next: Integration, record: IntegrationGrant | undefined, standards: StandardsRead): StandardCode | undefined {
  return plannedUses(next, standards).find((use) => {
    const named = use.optional ? [] : namedAs(held, use.code)
    if (named.length === 0) return false
    // Required before under the same code and type: the update asks nothing of it and gives nothing new.
    if (held.type === next.type && (held.uses ?? []).some((each) => each.code === use.code && each.optional !== true)) return false
    const off = leftOff(held, named, record, standards)
    return use.groups.some((group) => off(group.id))
  })?.code
}

/** `answers`, the update's question as drawn, with the person's record answering each use the held declaration named, and the daily limits they set in place of the drawn ones. */
export function answeredFromRecord (update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, recordOf: (principal: string) => IntegrationGrant | undefined, use: Pick<BrokerUseMethods, 'grantedPrincipal'>, standards: StandardsRead): ReadonlyMap<string, ItemAnswer> {
  return new Map([...answers].map(([id, given]) => {
    const item = update.items.find((each) => each.id === id)
    if (item === undefined) return [id, given]
    const record = recordOf(item.principal)
    const limits = use.grantedPrincipal(item.principal)
    const budgets: GroupBudget[] = [...given.budgets ?? []]
    const uses = given.uses.flatMap(({ code, groups }) => {
      const named = namedAs(item.installed, code)
      if (named.length === 0) return [{ code, groups }]
      const off = leftOff(item.installed, named, record, standards)
      const kept = groups.filter((group) => !off(group))
      for (const group of kept) {
        const limit = limits.find((row) => row.group === group && named.some((each) => unversioned(each) === unversioned(row.code)))?.dailyBudget
        if (limit === undefined) continue
        const at = budgets.findIndex((each) => each.code === code && each.group === group)
        budgets.splice(at === -1 ? budgets.length : at, at === -1 ? 0 : 1, { code, group, dailyBudget: limit })
      }
      return kept.length === 0 ? [] : [{ code, groups: kept }]
    })
    return [id, { ...given, uses, ...(budgets.length === 0 ? {} : { budgets }) }]
  }))
}
