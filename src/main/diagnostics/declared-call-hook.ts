// How a report reads what became of declared calls (a contract call an installed name system declares) without importing the code that makes them: the wallet counts each request whose
// declarations it told the Crypto (`../wallet/crypto-reading.ts`), and whether a signed change was seen to land (`../wallet/name-change-forget.ts`). Counts only: a name, an
// address, a value, a contract, a site or a transaction has no place in a report. The words are of what the browser itself sees; the answering integration's account of what it
// did is its own.

/** What became of a request with declared calls on its contracts. */
export const DECLARED_CALL_OUTCOMES = [
  /** The declarations were told to the Crypto for one request. */
  'told',
  /** Its reading named what the call changes. */
  'named',
  /** Its reading named nothing: the Crypto did not read the call as a declared one. */
  'unnamed',
  /** No reading came of it: the Crypto could not read the request, or its answer broke a rule. */
  'refused'
] as const

export type DeclaredCallOutcome = typeof DECLARED_CALL_OUTCOMES[number]

export type DeclaredCalls = Readonly<Record<DeclaredCallOutcome, number>>

const zeroCalls = (): DeclaredCalls => Object.fromEntries(DECLARED_CALL_OUTCOMES.map((outcome) => [outcome, 0])) as DeclaredCalls

let outcomes: Record<DeclaredCallOutcome, number> = { ...zeroCalls() }

/** Counts one call whose reading ended as `outcome`. */
export function countDeclaredCall (outcome: DeclaredCallOutcome): void {
  outcomes[outcome] += 1
}

/** The endings as of now, for the `browser` block of a report: a copy, in the order above. */
export function declaredCallReading (): DeclaredCalls {
  return { ...outcomes }
}

/** The reading restated outcome by outcome: a reader that knows more cannot put it in a report. */
export function declaredCallsStated (reading: DeclaredCalls): DeclaredCalls {
  return Object.fromEntries(DECLARED_CALL_OUTCOMES.map((outcome) => [outcome, reading[outcome]])) as DeclaredCalls
}

/** What was seen after a signed call, as fixed words in groups: the report counts each word and never a name behind it. */
export const NAME_JUDGEMENTS = {
  /** For a signed call that changes names: whether the chain was seen showing the change before the browser stopped looking, or not seen yet (the names were left uncached). */
  landed: ['seen', 'not-seen-yet']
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
export function resetDeclaredCalls (): void {
  outcomes = { ...zeroCalls() }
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
