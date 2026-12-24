// The part of the first-visit question that is about codes (`Manifest.standards`): which declared codes are still to be
// asked, and what an answer to them becomes. Kept apart from ./install-consent-ask.ts so that file stays about capabilities.
import type { Broker } from '../../broker/broker-contracts.js'
import type { GivenUnder, ThroughBudget } from '../../broker/grants/code-grant-storage.js'
import type { CodeGrantAnswer, CodeGrantPlan } from '../../broker/use-contracts.js'
import type { Manifest } from '../../contracts/index.js'

/** What the person allowed of the declared codes, with the plan it was allowed against: `broker.use.grant` re-bounds the groups to that plan. */
export interface InstallCodes {
  readonly plan: CodeGrantPlan
  readonly groups: CodeGrantAnswer['groups']
}

/**
 * The plan of the codes `manifest` declares, narrowed to what the question can ask: a code this browser describes, not
 * declined this visit, with a group not yet granted. Undefined when there is nothing to ask. A code left out here is not
 * refused: it is asked for when the site calls `orivon.use`, as it would be without the declaration.
 */
export function declaredCodePlan (broker: Broker, origin: string, manifest: Manifest): CodeGrantPlan | undefined {
  const declared = manifest.standards
  if (declared === undefined || declared.length === 0) return undefined
  const plan = broker.use.plan(origin, declared)
  const askable = plan.codes.filter((entry) => entry.known && !entry.declined && entry.groups.some((group) => !group.alreadyGranted))
  return askable.length === 0 ? undefined : { ...plan, codes: askable, unasked: true }
}

/** The groups of `answered` that `plan` offered and are not granted, in the plan's order: what an answer can come to however broken the prompt. */
export function codesAllowed (plan: CodeGrantPlan, answered: CodeGrantAnswer['groups']): CodeGrantAnswer['groups'] {
  return plan.codes.flatMap((entry) => {
    const left = answered.find((candidate) => candidate.code === entry.code)?.groups ?? []
    const groups = entry.groups.filter((group) => !group.alreadyGranted && left.includes(group.id)).map((group) => group.id)
    // A daily budget travels with its group, and only for a group that is allowed: the broker bounds it again when it records the grant.
    const budgets = Object.fromEntries(groups.flatMap((group) => {
      const given = answered.find((candidate) => candidate.code === entry.code)?.budgets
      return given !== undefined && Object.hasOwn(given, group) ? [[group, given[group]]] : []
    })) as Record<string, number>
    // So does the figure for what a site may use through an integration; the broker bounds it again, and keeps it for a site only.
    const figures = Object.fromEntries(groups.flatMap((group) => {
      const given = answered.find((candidate) => candidate.code === entry.code)?.through
      return given !== undefined && Object.hasOwn(given, group) ? [[group, given[group]]] : []
    })) as Record<string, ThroughBudget>
    return groups.length === 0 ? [] : [{ code: entry.code, groups, ...(Object.keys(budgets).length === 0 ? {} : { budgets }), ...(Object.keys(figures).length === 0 ? {} : { through: figures }) }]
  })
}

/** Grants what the person allowed, remembered and marked as asked at install, with what the page the question was on was served `under` when that is known. A grant that fails is logged and not thrown: the app is already let in. */
export function grantAllowedCodes (broker: Broker, origin: string, codes: InstallCodes | undefined, under?: GivenUnder): void {
  if (codes === undefined || codes.groups.length === 0) return
  try {
    broker.use.grant(origin, codes.plan, { decision: 'remembered', groups: codes.groups }, { askedAtInstall: true, ...(under === undefined ? {} : { givenUnder: under }) })
  } catch (error) {
    console.error('[install-consent] a code could not be granted after the person accepted', origin, error)
  }
}
