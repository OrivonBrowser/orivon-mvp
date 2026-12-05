// How the host asks main whether the word of the reader behind a load row counts as the check of the bytes it serves, which only main knows: the person's Web3 Score providers rate it.

/**
 * `ask` as a question that fails closed: a host given no way to ask, an ask that fails and a read that was stopped meanwhile are a word that does not count, so a failure never
 * lets a read through a row.
 */
export function failingClosed (ask: ((row: string) => Promise<boolean>) | undefined): (row: string, signal?: AbortSignal) => Promise<boolean> {
  return async (row, signal) => {
    if (ask === undefined || signal?.aborted === true) return false
    try {
      return await ask(row)
    } catch {
      return false
    }
  }
}

/** The first of `rows`, in the order given, whose word counts; each is asked in turn and none after the one found. */
export async function firstCounting<Row extends { readonly row: string }> (rows: readonly Row[], counts: (row: string, signal?: AbortSignal) => Promise<boolean>, signal?: AbortSignal): Promise<Row | undefined> {
  for (const candidate of rows) {
    if (await counts(candidate.row, signal)) return candidate
  }
  return undefined
}
