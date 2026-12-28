// The install question of an extension as the question panel draws it: a row for what the extension reaches and each standard it
// uses from the browser, each at the level the one risk table gives it, and an agree button that needs two presses while a high
// or severe row is on. The words come from `describeExtensionInstall` (../../broker/policy/extension-install-description.ts); this file
// only lays them out. No `electron` import, so it is unit tested without a window.
import type { ExtensionInstallDescription, ExtensionInstallRows } from '../../broker/policy/extension-install-description.js'
import { integrationGrantRisk } from '../../standards/risk-table.js'
import { riskLevelOf } from '../consent/risk-scale.js'
import type { QuestionChoice, QuestionSpec } from '../shell/question/question-spec.js'
import { MAX_CHOICES } from '../shell/question/question-spec.js'

/** The buttons, by index. */
export const AGREE = 0
export const CANCEL = 1

/** The most standards the question lists before it says how many more there are. */
const MAX_LISTED_USES = 8
/** A code longer than this does not fit beside a row's words, so the row's detail begins with it. */
const TAG_FITS = 40

const HOST_ICON = 'https.connect'
const OTHER_ICON = 'web.context'
const USE_ICON = 'code-network'

/** A row as laid out, with the risk it was given from the table; the level a chip shows is read from it. */
interface Laid {
  readonly choice: Omit<QuestionChoice, 'id'>
  readonly risk: number | undefined
  /** What an 'and N more' row calls this one. */
  readonly named: readonly string[]
}

function rowsOf (rows: ExtensionInstallRows): readonly Laid[] {
  const host: Laid[] = rows.host === undefined || rows.reach === 'none' ? [] : [{ choice: { icon: HOST_ICON, message: rows.host, fixed: true }, risk: integrationGrantRisk('extension', rows.reach), named: [rows.host] }]
  const permissions = rows.permissions.map((words): Laid => ({ choice: { icon: OTHER_ICON, message: words, fixed: true }, risk: undefined, named: [words] }))
  // The riskiest first, so a fold never leaves a graver standard unlisted than one it shows.
  const uses = [...rows.uses].sort((a, b) => b.risk - a.risk).map((use): Laid => {
    const fits = use.code.length <= TAG_FITS
    const detail = fits ? use.detail : [use.code, use.detail].filter((line) => line !== '').join('\n')
    return {
      choice: { icon: USE_ICON, message: `Uses from your browser: ${use.words}`, ...(detail === '' ? {} : { detail }), ...(fits ? { tag: use.code } : {}), fixed: true },
      risk: use.risk,
      named: [`${use.code}: ${use.words}`]
    }
  })
  return [...host, ...permissions, ...collapsed(uses, MAX_LISTED_USES)]
}

/** At most `keep` rows: the rest become one row that says how many there are, names each, and carries the highest risk among them, so a hidden row can still make the agree button need two presses. */
function collapsed (rows: readonly Laid[], keep: number): readonly Laid[] {
  if (rows.length <= keep) return rows
  const hidden = rows.slice(keep - 1)
  const named = hidden.flatMap((row) => row.named)
  const risks = hidden.flatMap((row) => row.risk === undefined ? [] : [row.risk])
  const more: Laid = { choice: { icon: hidden[0]?.choice.icon ?? OTHER_ICON, message: `and ${String(named.length)} more`, detail: named.join('\n'), fixed: true }, risk: risks.length === 0 ? undefined : Math.max(...risks), named }
  return [...rows.slice(0, keep - 1), more]
}

/**
 * The question for `description`. A description with no rows (a removal) is asked as plain words. The agree button is the
 * first and the way out the last, and Escape, a closed tab and a navigation all answer with the way out.
 */
export function extensionInstallQuestion (description: ExtensionInstallDescription): QuestionSpec {
  const shown = description.rows === undefined ? [] : collapsed(rowsOf(description.rows), MAX_CHOICES)
  const choices = shown.map((row, index): QuestionChoice => ({ id: `r${String(index)}`, ...row.choice, ...(row.risk === undefined ? {} : { risk: riskLevelOf(row.risk) }) }))
  return {
    kind: 'consent',
    warning: description.warning,
    buttons: [description.accept ?? 'Add extension', 'Cancel'],
    cancelId: CANCEL,
    guarded: [AGREE],
    // The button that agrees needs a second press while a high or severe row is on.
    doublePressWhenRisky: [AGREE],
    focus: 'dialog',
    title: description.title,
    message: description.message,
    ...(description.detail === '' ? {} : { detail: description.detail }),
    ...(choices.length === 0 ? {} : { choices }),
    ...(description.rows === undefined ? {} : { facts: [...(description.rows.carried === undefined ? [] : [description.rows.carried]), description.rows.score] })
  }
}
