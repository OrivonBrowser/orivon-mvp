// The mark each row of the Integrations page wears: what the Web3 Score providers say of the integration, as the level they
// gave drawn in the provider's own look, or Web? when none has judged it. A built-in is judged like any other row. Reads what
// the providers last settled (./integration-verdicts.ts) and never waits on one; a redraw is announced when an answer lands.
// Electron-free: the verdicts and the providers' marks come in.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationMark } from '../../trust/integration-mark.js'
import { lookOf } from '../../trust/provider-marks.js'
import type { MarksLookup } from '../../trust/provider-marks.js'
import { warningNote } from '../../trust/warning-words.js'
import { isScoreLevel } from '../../trust/website-level.js'
import type { IntegrationJudgement, IntegrationVerdicts } from './integration-verdicts.js'
import type { PageList } from './page-rows.js'

/** What the domain knows of the mark of a row. */
export interface MarkFacts {
  /** The mark a row wears, or undefined for a row that is no integration's code to judge. */
  readonly markOf: (entry: IntegrationEntry) => IntegrationMark | undefined
}

/**
 * The mark one judgement earns. A level is drawn as the mark it is on the website scale; the provider's restyle and the mark
 * its evaluation names come from the marks of the provider that gave the level, never another's, and while those are being
 * asked for the first time the graded mark is Orivon's own. No judgement is Web?, with the reason, and never a look; it keeps the
 * red "!" when a provider that already answered warns, since the first provider's answer can only add to the warnings.
 */
export function integrationMarkOf (judgement: IntegrationJudgement, marksFor: (address: string) => MarksLookup): IntegrationMark {
  if (judgement.kind === 'none') {
    const held = warningNote(judgement.warnings ?? [])
    return { level: null, why: judgement.why, ...(held === undefined ? {} : { warning: held }) }
  }
  const { level, by, address, mark, warnings } = judgement
  if (!isScoreLevel(level)) return { level: null, why: 'no-score' }
  const look = lookOf(by, marksFor(address).marks, mark, level, level)
  const warning = warningNote(warnings)
  return { level, by, ...(look === undefined ? {} : { look }), ...(warning === undefined ? {} : { warning }) }
}

/** A placeholder gathers nothing, a widget runs as its site and the engine row is the browser's own networking: none is an integration's code, so none wears a mark. */
const wearsMark = (entry: IntegrationEntry): boolean => entry.placeholder !== true && entry.widget === undefined && entry.engine !== true

export function integrationMarkFacts (verdicts: Pick<IntegrationVerdicts, 'judgementOf'>, marksFor: (address: string) => MarksLookup): MarkFacts {
  return { markOf: (entry) => wearsMark(entry) ? integrationMarkOf(verdicts.judgementOf(entry), marksFor) : undefined }
}

/** `list` with the mark of each row. Rows of one integration (one for each code it answers) share its mark. */
export function withMarks (list: PageList, entries: readonly IntegrationEntry[], facts: MarkFacts): PageList {
  const byId = new Map<string, IntegrationEntry>()
  for (const entry of entries) if (!byId.has(entry.id)) byId.set(entry.id, entry)
  const marks = new Map<string, IntegrationMark | undefined>()
  return {
    ...list,
    rows: list.rows.map((row) => {
      const entry = byId.get(row.id)
      if (entry === undefined) return row
      if (!marks.has(row.id)) marks.set(row.id, facts.markOf(entry))
      const mark = marks.get(row.id)
      return mark === undefined ? row : { ...row, mark }
    })
  }
}
