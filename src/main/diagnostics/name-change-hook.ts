// How a report reads how the changes of where a name points ended, without importing the code that makes them: src/main/names/ fills the reader once,
// when the ENS resolver is installed. Before that, and in a unit test, nothing was changed. Counts only: a name, an address, a value or a transaction has
// no place in a report.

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
