// How a report reads how the changes of where a name points ended, without importing the code that makes them: src/main/names/ fills the reader once,
// when the ENS resolver is installed. Before that, and in a unit test, nothing was changed. Counts only: a name, an address, a value or a transaction has
// no place in a report. Beside how a change ended it reads what the judgement of the name found, in fixed words and as counts.

/** How a change ended: as the site is answered, or the stage it could not get past. */
export const NAME_CHANGE_OUTCOMES = [
  'sent', 'seen', 'declined', 'not-manager', 'no-resolver', 'failed',
  /** The site asked for something that is no name, or no value of the three kinds. */
  'invalid',
  /** The name's resolver or owner could not be judged, so nothing was asked of the person. */
  'unjudged',
  /** A read of the chain, or the broadcast, could not be made. */
  'unreachable',
  /** The wallet could not ask for the signature, or gave back what was not asked. */
  'wallet',
  /** The call ended before the person answered, or before the change was sent. */
  'stopped'
] as const

export type NameChangeOutcome = typeof NAME_CHANGE_OUTCOMES[number]

export type NameChanges = Readonly<Record<NameChangeOutcome, number>>

const NONE: NameChanges = Object.fromEntries(NAME_CHANGE_OUTCOMES.map((outcome) => [outcome, 0])) as NameChanges

let reader: () => NameChanges = () => NONE

export function setNameChangeReader (next: typeof reader): void {
  reader = next
}

/** The changes' ends as of now, for the `browser` block of a report. It never throws: a report that cannot read them is still a report. */
export function nameChangeReading (): NameChanges {
  try {
    return reader()
  } catch {
    return NONE
  }
}

/** The reading restated outcome by outcome: a reader that knows more cannot put it in a report. */
export function nameChangesStated (reading: NameChanges): NameChanges {
  return Object.fromEntries(NAME_CHANGE_OUTCOMES.map((outcome) => [outcome, reading[outcome]])) as NameChanges
}

/** What the judgement of a name found, as fixed words in groups: the report counts each word and never a name behind it. */
export const NAME_JUDGEMENTS = {
  /** Which registry named the owner. */
  registry: ['v1', 'v2'],
  /** Whether the owner's entry is the name's own or an ancestor's. */
  entry: ['own', 'ancestor'],
  /** The shape of the resolver's setter: the name written out (ENSv2 resolvers) or its node. */
  setter: ['name', 'node'],
  /** Whether the name's registry named the resolver or a composite resolver handed the name to it, as the ENSv1 mirror does. */
  resolver: ['direct', 'mirrored'],
  /** The change would end the name's other records: the resolver says it has none of its own, or does not say. */
  records: ['inherited', 'unknown'],
  /** Why a name was not judged. */
  unjudged: ['owner', 'resolver-not-found', 'resolver-not-judged', 'resolver-not-read', 'v2-refuses']
} as const

export type NameJudgementGroup = keyof typeof NAME_JUDGEMENTS
export type NameJudgementWord<G extends NameJudgementGroup> = typeof NAME_JUDGEMENTS[G][number]
export type NameJudgements = { readonly [G in NameJudgementGroup]: Readonly<Record<NameJudgementWord<G>, number>> }

/** Every word at zero, group by group, in the order above. */
export function noJudgements (): NameJudgements {
  return Object.fromEntries(Object.entries(NAME_JUDGEMENTS).map(([group, words]) => [group, Object.fromEntries(words.map((word) => [word, 0]))])) as unknown as NameJudgements
}

let judgementReader: () => NameJudgements = noJudgements

export function setNameJudgementReader (next: typeof judgementReader): void {
  judgementReader = next
}

/** The judgements as of now, for the `browser` block of a report. It never throws. */
export function nameJudgementReading (): NameJudgements {
  try {
    return judgementReader()
  } catch {
    return noJudgements()
  }
}

/** The reading restated group by group and word by word: a reader that knows more cannot put it in a report. */
export function nameJudgementsStated (reading: NameJudgements): NameJudgements {
  const given = reading as unknown as Record<string, Record<string, unknown> | undefined>
  const said: Record<string, Record<string, number>> = {}
  for (const [group, words] of Object.entries(NAME_JUDGEMENTS)) {
    const counts = given[group]
    said[group] = Object.fromEntries(words.map((word) => {
      const count = counts?.[word]
      return [word, typeof count === 'number' && Number.isFinite(count) ? count : 0]
    }))
  }
  return said as unknown as NameJudgements
}
