// A row of a question can stand for several groups of several codes: `./code-grant-words.ts` folds the rows that tell the person the same thing into one
// switch. This is the one place that says which groups an answer to a row decides, so the wording and every reader of an answer agree.

/** One group of one code. */
export interface CodeGroupPair {
  readonly code: string
  readonly group: string
}

/** What a row of the question names: its own code and group, and the others it stands for when rows were folded into it. A code no module describes has no group. */
export interface RowPairs<G extends string | undefined = string | undefined> {
  readonly code: string
  readonly group: G
  readonly also?: readonly CodeGroupPair[]
}

/** Every group of every code `row` stands for, the row's own first. */
export function pairsOf<G extends string | undefined> (row: RowPairs<G>): ReadonlyArray<{ readonly code: string, readonly group: string | G }> {
  return [{ code: row.code, group: row.group }, ...row.also ?? []]
}
