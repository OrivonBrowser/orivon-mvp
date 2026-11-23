// The Web3 mark a package wears: the mark of its weakest member, so a package is never shown safer than its weakest part. Pure: the marks of the members
// come in (`integration-marks.ts` gives each row its own), nothing is asked of a provider here.
import type { IntegrationMark } from '../../trust/integration-mark.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'

/**
 * The mark of a package, from the marks of the integrations it holds; none when it holds none that is judged at all (an always-on protocol or an engine row
 * gives no mark). A member no provider judged could be at any level, so it counts as weaker than every judged one but a Level 1:
 * a Level 1 member makes the package Level 1, else an unjudged member makes it Web?, else it is the lowest judged level. The first member that earns the
 * result lends its mark whole (the provider's name, its look, why it is unjudged), and a warning any member carries is kept, since a warning is no level.
 */
export function weakestMark (marks: readonly IntegrationMark[]): IntegrationMark | undefined {
  const weakest = marks.find((mark) => mark.level === 1)
    ?? marks.find((mark) => mark.level === null)
    ?? marks.reduce<IntegrationMark | undefined>((lowest, mark) => lowest === undefined || (mark.level ?? 0) < (lowest.level ?? 0) ? mark : lowest, undefined)
  if (weakest === undefined || weakest.warning !== undefined) return weakest
  const warning = marks.find((mark) => mark.warning !== undefined)?.warning
  return warning === undefined ? weakest : { ...weakest, warning }
}

/** The mark of the package that holds `rows`: each integration counted once, however many codes it answers, and a row that wears no mark left out. */
export function packageMarkOf (rows: readonly IntegrationEntry[], markOf: (entry: IntegrationEntry) => IntegrationMark | undefined): IntegrationMark | undefined {
  const seen = new Set<string>()
  const marks: IntegrationMark[] = []
  for (const row of rows) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    const mark = markOf(row)
    if (mark !== undefined) marks.push(mark)
  }
  return weakestMark(marks)
}
