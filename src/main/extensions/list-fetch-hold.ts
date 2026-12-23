// A content blocker fetches newer filter lists as soon as it starts, beside the first page a person asked for. The lists
// it ships with already filter, so those fetches wait until a first page is whole, or for a limit. Durable: no Electron.

/** The longest a blocker's own fetch waits, counted from its first one. The blocker Orivon carries gives a fetch up after 30 s with no
 * byte and asks the next mirror, so a longer wait would read to it as a server that failed. */
export const LIST_FETCH_LIMIT_MS = 25_000

export interface ListFetchHold {
  /** A web page has loaded whole. */
  readonly pageWhole: () => void
  /** Settles when a fetch may go; undefined when it may at once. */
  readonly wait: () => Promise<void> | undefined
}

export function createListFetchHold (limitMs: number): ListFetchHold {
  let done = false
  let held: Promise<void> | undefined
  let release: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const end = (): void => {
    done = true
    if (timer !== undefined) clearTimeout(timer)
    release?.()
  }

  return {
    pageWhole: end,
    wait () {
      if (done) return undefined
      held ??= new Promise<void>((resolve) => {
        release = resolve
        timer = setTimeout(end, limitMs)
        timer.unref?.()
      })
      return held
    }
  }
}
