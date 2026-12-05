// What a reach rule leaves of an integration that declares a use it refuses. A rule that refuses a use the declaration marks optional does not refuse the integration: the use is left
// off, offered to nobody and granted to nobody, and the integration is added with the rest. A use the integration cannot do without is never left off: a refusal that remains after
// the optional uses it names are gone refuses the whole integration, with every refusal it had, so no rule refuses less than it did. The rules are the ones the install makes
// (`reach-checks.ts`); this file only decides which uses a refusal is about, by what the refusal does when a use is taken out.
import type { Integration, StandardCode } from '../../contracts/index.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { typeWords } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import type { PlannedUse } from './planned-uses.js'

/** One optional use a rule of this version refuses to the integration: the browser never gives it. */
export interface LeftOffUse {
  readonly code: StandardCode
  /** What the person reads, as the report and the integration's page say it. */
  readonly words: string
}

export interface JudgedUses {
  /** The uses the integration keeps: the ones offered to the person and the only ones that can be granted. All of them when nothing is left off or the integration is refused whole. */
  readonly uses: readonly PlannedUse[]
  readonly leftOff: readonly LeftOffUse[]
  /** What refuses the integration whole: empty when the declaration passes, or passes once its optional uses are left off. */
  readonly refusals: readonly Refusal[]
}

/** The words of a rule that refuses `code` to an integration of `type`. */
export function leftOffWords (type: Integration['type'], code: StandardCode): string {
  const kind = typeWords(type)
  return `A rule of this version refuses ${code} to ${/^[aeiou]/i.test(kind) ? 'an' : 'a'} ${kind}.`
}

/** The words of a use that breaks no rule alone, when its integration is refused whole for another use it cannot do without: the use is off with it. */
function refusedWithWords (type: Integration['type'], code: StandardCode): string {
  const kind = typeWords(type)
  return `A rule of this version refuses ${/^[aeiou]/i.test(kind) ? 'an' : 'a'} ${kind} a use it cannot do without, so ${code} stays off with it.`
}

const sameRefusal = (one: Refusal, other: Refusal): boolean => one.code === other.code && one.words === other.words

/** Whether taking `use` out of `uses` ends some refusal `refusals` hold: the refusal is about it, whether it names it alone or beside another use. */
function isNamedBy (use: PlannedUse, uses: readonly PlannedUse[], refusals: readonly Refusal[], refusalsOf: (uses: readonly PlannedUse[]) => readonly Refusal[]): boolean {
  const without = refusalsOf(uses.filter((other) => other !== use))
  return refusals.some((refusal) => !without.some((left) => sameRefusal(left, refusal)))
}

/**
 * What the entry says of each use of a declaration refused whole (`judgeUses` returned refusals): a use some refusal is about reads as that rule's, and any other use, which breaks no rule
 * alone, reads as refused with its integration, so no use is said to be refused by a rule that is about another.
 */
export function refusedWholeWords (declaration: Pick<Integration, 'type'>, uses: readonly PlannedUse[], refusals: readonly Refusal[], refusalsOf: (uses: readonly PlannedUse[]) => readonly Refusal[]): readonly LeftOffUse[] {
  return uses.map((use): LeftOffUse => ({ code: use.code, words: isNamedBy(use, uses, refusals, refusalsOf) ? leftOffWords(declaration.type, use.code) : refusedWithWords(declaration.type, use.code) }))
}

/**
 * `uses` judged by `refusalsOf`, the reach checks of the declaration over a list of uses. An optional use some refusal is about is left off, every one of them: a pair of uses that are refused
 * together (one that reaches the person's keys beside one that can send data out) goes together when both are optional, and only the optional one goes when the other is required. When a
 * refusal remains with those gone, a use the integration cannot do without is what it is about, so nothing is left off and the integration is refused with what it was refused for.
 */
export function judgeUses (declaration: Pick<Integration, 'type'>, uses: readonly PlannedUse[], refusalsOf: (uses: readonly PlannedUse[]) => readonly Refusal[]): JudgedUses {
  const all = refusalsOf(uses)
  if (all.length === 0) return { uses, leftOff: [], refusals: [] }
  const named = uses.filter((use) => use.optional && isNamedBy(use, uses, all, refusalsOf))
  if (named.length === 0 || refusalsOf(uses.filter((use) => !named.includes(use))).length > 0) return { uses, leftOff: [], refusals: all }
  return {
    uses: uses.filter((use) => !named.includes(use)),
    leftOff: named.map((use): LeftOffUse => ({ code: use.code, words: leftOffWords(declaration.type, use.code) })),
    refusals: []
  }
}

/**
 * Says to the log and to the report which uses an install or an update left off an integration, in the words the integration's page and a later start say them in, so a person who sees
 * the integration without a use knows why. Nothing is said for an integration that left nothing off.
 */
export function reportLeftOff (principal: string, type: Integration['type'], leftOff: readonly LeftOffUse[], log: (message: string) => void = (message) => { console.warn(message) }): void {
  if (leftOff.length === 0) return
  const lines = [`principal ${principal}`, ...leftOff.map((left) => left.words)]
  for (const line of lines.slice(1)) log(`[integrations] ${principal}: ${line} It is added without it.`)
  noteProblem({ area: 'integration', summary: `A rule of this version left a use off an integration you added (${typeWords(type)}).`, code: 'rule-left-off', detail: lines.join('\n') })
}
