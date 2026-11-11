// What the report and the log say of the changes a site asked of where a name points: how many ended each way, and what the judgement of the name
// found, as counts. A name, an address, a value or a transaction has no place here, in the log line each ending writes or in the report.
import { NAME_CHANGE_OUTCOMES, noJudgements } from '../diagnostics/name-change-hook.js'
import type { NameChangeOutcome, NameChanges, NameJudgementWord, NameJudgements } from '../diagnostics/name-change-hook.js'

/** What the judgement of a name that may be changed found, without the name. */
export interface JudgedName {
  readonly registry: NameJudgementWord<'registry'>
  /** The owner's entry is the name's own and not an ancestor's. */
  readonly own: boolean
  readonly setter: NameJudgementWord<'setter'>
  readonly mirrored: boolean
  readonly otherRecords?: NameJudgementWord<'records'>
}

export class NameChangeStats {
  readonly #counts = Object.fromEntries(NAME_CHANGE_OUTCOMES.map((outcome) => [outcome, 0])) as Record<NameChangeOutcome, number>
  readonly #judged = noJudgements() as { -readonly [G in keyof NameJudgements]: { -readonly [W in keyof NameJudgements[G]]: number } }

  constructor (private readonly log: (line: string) => void = () => {}) {}

  noted (outcome: NameChangeOutcome): void {
    this.#counts[outcome] += 1
    this.log(`[names] record change: ${outcome}`)
  }

  /** A name the judgement found a way to change: which registry, entry, setter and resolver it met, and whether other records would end. */
  judged (found: JudgedName): void {
    const entry = found.own ? 'own' : 'ancestor'
    const resolver = found.mirrored ? 'mirrored' : 'direct'
    this.#judged.registry[found.registry] += 1
    this.#judged.entry[entry] += 1
    this.#judged.setter[found.setter] += 1
    this.#judged.resolver[resolver] += 1
    if (found.otherRecords !== undefined) this.#judged.records[found.otherRecords] += 1
    this.log(`[names] record judged: registry ${found.registry}, entry ${entry}, setter ${found.setter}, resolver ${resolver}${found.otherRecords === undefined ? '' : `, records ${found.otherRecords}`}`)
  }

  /** A name the judgement could not decide, and the fixed reason. */
  refused (reason: NameJudgementWord<'unjudged'>): void {
    this.#judged.unjudged[reason] += 1
    this.log(`[names] record judged: not judged, ${reason}`)
  }

  reading (): NameChanges {
    return { ...this.#counts }
  }

  judgements (): NameJudgements {
    return structuredClone(this.#judged)
  }
}
