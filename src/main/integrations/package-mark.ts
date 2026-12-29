// The Web3 mark a package wears: only when all of it is Web3. A package is a grouping for the person's eyes, never judged as a whole, so it shows the mark
// of Level 4 only when every integration that wears a mark is at Level 4, and nothing otherwise. Pure: the marks of the members come in
// (`integration-marks.ts` gives each row its own), nothing is asked of a provider here.
import type { IntegrationMark } from '../../trust/integration-mark.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'

/**
 * The mark of a package, from the marks of the integrations it holds: the Web3 mark (Level 4) when every one of them is at Level 4, and none otherwise, so a member no
 * provider judged (Web?) or one at a lower level leaves the package with no mark at all, and so does a package that holds no mark (an always-on protocol or an engine
 * row gives none). The first member lends its mark whole (the provider's name, its look), and a warning any member carries is kept on it, since a warning is no level.
 */
export function web3PackageMark (marks: readonly IntegrationMark[]): IntegrationMark | undefined {
  const first = marks[0]
  if (first === undefined || marks.some((mark) => mark.level !== 4)) return undefined
  if (first.warning !== undefined) return first
  const warning = marks.find((mark) => mark.warning !== undefined)?.warning
  return warning === undefined ? first : { ...first, warning }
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
  return web3PackageMark(marks)
}
