// What the code-grant ledger is told about an integration's uses: what was offered and what the person agreed to. Shared by the
// install and the update, which both ask about codes and record the answer the same way.
import type { CodeGrantAnswer, CodeGrantPlan, PlanCode } from '../../broker/use-contracts.js'
import type { ItemAnswer } from './install-prompt.js'
import type { PlannedUse, StandardsRead } from './planned-uses.js'

/** What each code the integration uses is called ("Ethereum network"), by code; a code the browser does not describe is left out. */
export function titlesOf (standards: StandardsRead, uses: readonly PlannedUse[]): Readonly<Record<string, string>> {
  return Object.fromEntries(uses.flatMap((use) => {
    const title = standards.view.describe(use.code)?.title
    return title === undefined ? [] : [[use.code, title]]
  }))
}

/** What the ledger is told was offered: the groups of each code the browser describes. */
export function offered (uses: readonly PlannedUse[], origin: string): CodeGrantPlan {
  const codes = uses.filter((use) => use.defined).map((use): PlanCode => ({
    code: use.code,
    known: true,
    declined: false,
    groups: use.groups.map((group) => ({ id: group.id, words: group.words, risk: group.risk, section: group.section, alreadyGranted: false }))
  }))
  return { origin, codes, unasked: codes.length > 0 }
}

export const answerOf = (given: ItemAnswer): CodeGrantAnswer => ({ decision: 'remembered', groups: given.uses.map((use) => ({ code: use.code, groups: use.groups })) })
