// What the report says of the changes a site asked of where a name points: how many ended each way, as counts. A name, an address, a value or a
// transaction has no place here, in the log line each ending writes or in the report.
import { NAME_CHANGE_OUTCOMES } from '../diagnostics/name-change-hook.js'
import type { NameChangeOutcome, NameChanges } from '../diagnostics/name-change-hook.js'

export class NameChangeStats {
  readonly #counts = Object.fromEntries(NAME_CHANGE_OUTCOMES.map((outcome) => [outcome, 0])) as Record<NameChangeOutcome, number>

  constructor (private readonly log: (line: string) => void = () => {}) {}

  noted (outcome: NameChangeOutcome): void {
    this.#counts[outcome] += 1
    this.log(`[names] record change: ${outcome}`)
  }

  reading (): NameChanges {
    return { ...this.#counts }
  }
}
