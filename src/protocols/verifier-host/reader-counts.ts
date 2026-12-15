// How the host asks main whether the word of the reader behind a load row counts as the check of the bytes it serves, which only main knows: the person's Web3 Score providers rate it.

/**
 * `ask` as a question that fails closed: a host given no way to ask, an ask that fails and a read that was stopped meanwhile (`signal`, before the ask or while it waits) are a word that does not count, so a failure never
 * lets a read through a row.
 */
export function failingClosed (ask: ((row: string) => Promise<boolean>) | undefined): (row: string, signal?: AbortSignal) => Promise<boolean> {
  return async (row, signal) => {
    if (ask === undefined || signal?.aborted === true) return false
    let release = (): void => {}
    try {
      const answer = ask(row)
      if (signal === undefined) return await answer
      const stopped = new Promise<boolean>((resolve) => {
        const onStop = (): void => { resolve(false) }
        signal.addEventListener('abort', onStop, { once: true })
        release = () => { signal.removeEventListener('abort', onStop) }
      })
      return await Promise.race([answer, stopped])
    } catch {
      return false
    } finally {
      release()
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
