// What a load held back from a source nothing can check is called: by the question the person is asked, by the step list, and by the offers beside them.

import type { InstalledRows } from './load-order.js'
import { SourceHeld } from './records.js'
import type { NameRecord } from './records.js'
import type { WalkStep } from './walk.js'

/** What the step list says of a load held for a source nothing can check. */
const HELD_WORDS = 'a source Orivon cannot check, held until you answer'

/** What a question about a held load calls the source of a row that asks an integration for a scheme's addresses, where a server would be named. */
const readerOf = (row: string, installed: InstalledRows): string | undefined => {
  const integration = Object.hasOwn(installed, row) ? installed[row]?.integration : undefined
  return integration === undefined ? undefined : `the integration ${integration}`
}

/** The host of the first web server a record of `records` names, for the offer to load from it. */
export function serverOf (records: readonly NameRecord[]): string | undefined {
  for (const record of records) {
    if (record.pointer.kind === 'url' && URL.canParse(record.pointer.url)) return new URL(record.pointer.url).host
  }
  return undefined
}

/** The name resolver or Ethereum node `unproven`, in words, that said where `step`'s record points without proving it. */
const unprovenWho = (step: Extract<WalkStep, { kind: 'try' }>, unproven: string): string =>
  step.record.provenance.via === 'integration' ? `the name resolver ${unproven}` : `the Ethereum node ${unproven}`

/** The hold at `step`, in the few words a step list gives it. */
export const heldWords = (step: Extract<WalkStep, { kind: 'try' }>): string => step.unprovenBy === undefined ? HELD_WORDS : `${unprovenWho(step, step.unprovenBy)} does not prove its answers`

/** The hold at `step`, a source nothing can check reached by a site that holds permissions the person has not confirmed for one. A load an unproven Ethereum node or an installed name resolver pointed at is held whatever the row, and the question names it. */
export function heldAt (name: string, step: Extract<WalkStep, { kind: 'try' }>, installed: InstalledRows, nameRow?: string): SourceHeld {
  const server = serverOf([step.record]) ?? readerOf(step.row, installed)
  if (step.unprovenBy !== undefined) {
    const said = step.record.provenance
    const through = said.via === 'integration' ? { ...(nameRow === undefined ? {} : { row: nameRow }), nodes: said.provedBy ?? [] } : undefined
    return new SourceHeld(step.row, `${name} holds permissions it was given while its files were checked, and ${unprovenWho(step, step.unprovenBy)}, which said where it points, does not prove its answers, so its content is held back until the person answers`, server, step.unprovenBy, through === undefined ? undefined : true, through)
  }
  return new SourceHeld(step.row, `${name} holds permissions it was given while its files were checked, so a source Orivon cannot check is held back until the person answers`, server)
}
