// What a row needs answered, from what it says it uses: every use that is not optional, except that the uses of a family are
// alternatives. A row that pays in the coin it is asked to pay (the direct transfer) lists the uses of Ether and the uses of
// Bitcoin as two families, and one family answered whole is all it needs. Health reads the first use that is needed and
// unanswered, and the Uses line of the row reads which unanswered uses the row does without, so the two cannot disagree.
import type { EntryUse } from './registry-model.js'

export interface NeededUses {
  /** The first use the row needs and nothing answers, or undefined when the row has what it needs. */
  readonly unmet: EntryUse | undefined
  /** The codes nothing answers that the row does without now, because another family is answered whole. */
  readonly spared: ReadonlySet<string>
}

/** What a row that says it uses `uses` needs, with `answered` asked once for each code. */
export function neededUses (uses: readonly EntryUse[], answered: (code: string) => boolean): NeededUses {
  const needed = uses.filter((use) => use.optional !== true)
  const met = new Map(needed.map((use) => [use.code, answered(use.code)]))
  const isMet = (use: EntryUse): boolean => met.get(use.code) === true
  const families = new Map<string, EntryUse[]>()
  for (const use of needed) if (use.family !== undefined) families.set(use.family, [...families.get(use.family) ?? [], use])
  const whole = [...families.values()].some((members) => members.every(isMet))
  const unmet = needed.find((use) => !isMet(use) && (use.family === undefined || !whole))
  const spared = new Set(whole ? needed.filter((use) => use.family !== undefined && !isMet(use)).map((use) => use.code) : [])
  return { unmet, spared }
}
