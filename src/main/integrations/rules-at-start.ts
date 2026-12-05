// What a start does about a rule this version holds that the version an integration was installed under did not. Each installed integration is held to the
// reach checks an install makes, over the declaration its row pins and the standards the browser holds now: a use a rule refuses is taken away (its groups are
// revoked in the broker and in the record of what was accepted), and the integration is turned off when it cannot do without the use. The row, its record and
// its data stay, so a version that allows the use again, or the person's own removal, decides what becomes of them. Run after the standards are put back and before
// any principal is registered, so a grant a rule refuses is never restored.
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { Integration, StandardCode } from '../../contracts/index.js'
import { providesOf } from '../../integrations/dependency-graph.js'
import { turnOffWhere } from '../../integrations/revoked-rows.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { ruleOfThisVersion, typeWords } from './install-refusals.js'
import type { IntegrationsService } from './integrations-service.js'
import { plannedUses } from './planned-uses.js'
import type { PlannedUse, StandardsRead } from './planned-uses.js'
import { installReachVerdicts } from './reach-checks.js'
import { withUseGroups } from './use-groups.js'

/** What a start reads and may change. */
export interface RulesAtStart {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants' | 'change' | 'privateSession'>
  readonly standards: StandardsRead
  readonly use: Pick<BrokerUseMethods, 'revokePrincipal'>
  readonly log?: (message: string) => void
}

/** One use a rule of this version refused to an installed integration, and what was done about it. */
export interface RuleRefusal {
  readonly principal: string
  readonly code: StandardCode
  /** The reason, in the words `revocationOf` gives a row Orivon turned off. */
  readonly words: string
  /** The groups taken away. */
  readonly revoked: readonly string[]
  /** The integration cannot do without the use, so its rows are off. */
  readonly turnedOff: boolean
}

/** The groups of `use` that `declaration` may have been given: those the browser lists now and any the record kept. */
const groupsOf = (use: PlannedUse, kept: readonly string[]): readonly string[] => [...new Set([...use.groups.map((group) => group.id), ...kept])]

function note (principal: string, type: Integration['type'], refusal: RuleRefusal): void {
  const lines = [`principal ${principal}`, refusal.words, `groups ${refusal.revoked.join(', ') || 'none held'}`, refusal.turnedOff ? 'turned off' : 'kept on']
  noteProblem({ area: 'integration', summary: `A rule of this version took a permission from an integration you installed (${typeWords(type)}).`, code: 'rule-recheck', detail: lines.join('\n') })
}

/**
 * Holds every installed integration to the reach checks again and acts on what a rule refuses now. A code the browser holds no definition of is skipped
 * for the session and never revoked, and so is a declaration that provides one: what it reaches is not known until the definition is back. Nothing
 * is judged in a private session, which writes neither the record nor the broker's grants. Returns the uses it took away, for the report.
 */
export function recheckInstalledRules ({ integrations, standards, use, log = (message) => { console.warn(message) } }: RulesAtStart): readonly RuleRefusal[] {
  if (integrations.privateSession) return []
  const found: RuleRefusal[] = []
  const seen = new Set<string>()
  for (const row of integrations.entries()) {
    const { principal, declaration } = row
    if (row.builtIn || principal === undefined || declaration === undefined || seen.has(principal)) continue
    seen.add(principal)
    const record = integrations.grants.get(principal)
    if (record === undefined) continue
    if (providesOf(declaration).some((code) => standards.view.lookup(code) === null)) {
      log(`[integrations] ${principal} is not held to the rules of this version in this run: a code it provides is not defined`)
      continue
    }
    const planned = plannedUses(declaration, standards)
    const refused = new Map<StandardCode, PlannedUse>()
    for (const { code } of installReachVerdicts(declaration, planned, standards.view)) {
      const planOf = planned.find((each) => each.code === code)
      if (planOf?.defined === true) refused.set(code, planOf)
    }
    let uses = record.uses
    let needed = false
    for (const [code, planOf] of refused) {
      const kept = record.uses.find((each) => each.code === code)?.groups ?? []
      const revoked: string[] = []
      for (const group of groupsOf(planOf, kept)) {
        try {
          if (use.revokePrincipal(principal, code, group)) revoked.push(group)
        } catch (error) {
          log(`[integrations] the group ${group} of ${code} was not taken from ${principal}: ${String(error)}`)
        }
      }
      if (kept.length > 0) uses = withUseGroups(uses, planOf, [])
      needed = needed || !planOf.optional
      const refusal: RuleRefusal = { principal, code, words: ruleOfThisVersion(declaration.type, code), revoked, turnedOff: !planOf.optional }
      log(`[integrations] ${principal}: ${refusal.words}${refusal.turnedOff ? ' It is turned off, with its data kept.' : ''}`)
      note(principal, declaration.type, refusal)
      found.push(refusal)
    }
    if (uses !== record.uses) {
      try {
        integrations.grants.put({ ...record, uses })
      } catch (error) {
        log(`[integrations] the record of ${principal} was not changed: ${String(error)}`)
      }
    }
    if (needed) {
      const off = integrations.change((entries) => ({ ok: true, entries: turnOffWhere(entries, (entry) => entry.principal === principal) }))
      if (!off.ok) log(`[integrations] ${principal} was not turned off: ${off.reason}`)
    }
  }
  return found
}
