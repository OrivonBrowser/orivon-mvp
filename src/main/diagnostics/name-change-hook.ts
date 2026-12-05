// How a report reads the calls that change the names a name system holds, without importing the code that makes them: the wallet's name-call sheet (`../wallet/name-call-sheet.ts`)
// counts each declared call it reads, once, as it reads it. Counts only: a name, an address, a value, a contract or a transaction has no place in a report. The words belong to what
// the browser itself sees of a call (how its reading ended, what the node showed), never to a name system: the report says how many were asked and how each was judged, and the
// answering integration's own account of what it did is its own.

/** How the browser's reading of a declared name call ended. */
export const NAME_CHANGE_OUTCOMES = [
  /** Every provider the person uses confirmed the declaration and the code is the checked one: the sheet words the call. */
  'read',
  /** The contract's code is not the code the providers confirmed the declaration of: the sheet says so as a danger. */
  'changed',
  /** The node could not be asked for the code, so the declaration is not read. */
  'unread',
  /** A provider the person uses has not confirmed the declaration, or is still asked, or is silent. */
  'dormant',
  /** The call is refused before anyone is asked (value sent, not canonical, a name outside the namespace, an answerer elsewhere), or the reader cannot word it. */
  'not-read'
] as const

export type NameChangeOutcome = typeof NAME_CHANGE_OUTCOMES[number]

export type NameChanges = Readonly<Record<NameChangeOutcome, number>>

const zeroChanges = (): NameChanges => Object.fromEntries(NAME_CHANGE_OUTCOMES.map((outcome) => [outcome, 0])) as NameChanges

let changes: Record<NameChangeOutcome, number> = { ...zeroChanges() }

/** Counts one call whose reading ended as `outcome`. */
export function countNameChange (outcome: NameChangeOutcome): void {
  changes[outcome] += 1
}

/** The endings as of now, for the `browser` block of a report: a copy, in the order above. */
export function nameChangeReading (): NameChanges {
  return { ...changes }
}

/** The reading restated outcome by outcome: a reader that knows more cannot put it in a report. */
export function nameChangesStated (reading: NameChanges): NameChanges {
  return Object.fromEntries(NAME_CHANGE_OUTCOMES.map((outcome) => [outcome, reading[outcome]])) as NameChanges
}

/** What the reading of a call found, as fixed words in groups: the report counts each word and never a name behind it. */
export const NAME_JUDGEMENTS = {
  /** How the answer to the declared read stands, for a call that was read: none declared, none made, or made and proven or not. */
  now: ['proven', 'unproven', 'unread', 'none'],
  /** What the answering integration said, when it made the call, of the name's other records: they are kept, the name has records of its own, or it did not say. Counted for a call that sets a record. */
  records: ['inherited', 'set', 'unknown'],
  /** For a signed call that sets or clears a record the browser can spell: whether the node was seen answering the new record before the browser stopped looking, or not seen yet (the names were left uncached). */
  landed: ['seen', 'not-seen-yet'],
  /** Why a call was not read. */
  unread: ['unconfirmed', 'pending', 'some-silent', 'code-changed', 'implementation-changed', 'code-unread', 'value-sent', 'not-canonical', 'name-outside', 'name-unreadable', 'answerer-elsewhere']
} as const

export type NameJudgementGroup = keyof typeof NAME_JUDGEMENTS
export type NameJudgementWord<G extends NameJudgementGroup> = typeof NAME_JUDGEMENTS[G][number]
export type NameJudgements = { readonly [G in NameJudgementGroup]: Readonly<Record<NameJudgementWord<G>, number>> }

/** Every word at zero, group by group, in the order above. */
export function noJudgements (): NameJudgements {
  return Object.fromEntries(Object.entries(NAME_JUDGEMENTS).map(([group, words]) => [group, Object.fromEntries(words.map((word) => [word, 0]))])) as unknown as NameJudgements
}

let judgements: Record<string, Record<string, number>> = noJudgements() as unknown as Record<string, Record<string, number>>

/** Counts one call's finding `word` in `group`. */
export function countNameJudgement<G extends NameJudgementGroup> (group: G, word: NameJudgementWord<G>): void {
  const counts = judgements[group]
  if (counts !== undefined) counts[word] = (counts[word] ?? 0) + 1
}

/** The findings as of now, for the `browser` block of a report: a copy. */
export function nameJudgementReading (): NameJudgements {
  return nameJudgementsStated(judgements as unknown as NameJudgements)
}

/** Sets every count back to zero: a test starts from nothing. */
export function resetNameCalls (): void {
  changes = { ...zeroChanges() }
  judgements = noJudgements() as unknown as Record<string, Record<string, number>>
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
