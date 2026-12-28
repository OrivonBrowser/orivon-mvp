// Whether the pages of an app served live are reading their files yet, and whether they still are, so that the download
// kept beside them knows when to start and when it has stopped being in their way.

/** How long, with no read waiting for its answer, before the pages count as gone quiet. */
export const PAGE_QUIET_MS = 3_000

/**
 * The longest a download waits for the first read of the page it stands behind. The shell notes a load when its navigation starts and the page's request
 * follows at once (`serve/page-loads.ts`), so a page that has not read by now is not going to: a tab that left, or a load that failed before it asked.
 */
export const PAGE_FIRST_READ_MS = 10_000

export class PageReads {
  #waiting = 0
  #timer: ReturnType<typeof setTimeout> | undefined
  #settle: () => void = () => {}
  #begin: () => void = () => {}

  /** Settles once a read has been answered and `PAGE_QUIET_MS` then passed with none waiting. Never rejects, and never settles for an app no page has read, unless the pages are over. */
  readonly quiet = new Promise<void>((resolve) => { this.#settle = resolve })

  /** Settles when a page has begun its first read, or the pages are over. Never rejects. */
  readonly begun = new Promise<void>((resolve) => { this.#begin = resolve })

  /** Counts `read` as one a page waits on until it is answered or fails. */
  async during<T> (read: () => Promise<T>): Promise<T> {
    this.#waiting += 1
    this.#begin()
    clearTimeout(this.#timer)
    try {
      return await read()
    } finally {
      this.#waiting -= 1
      if (this.#waiting === 0) this.#timer = setTimeout(this.#settle, PAGE_QUIET_MS)
    }
  }

  /** The pages are over, with a read or none: no page is in the way of the download any more, and none is to be waited for. */
  over (): void {
    clearTimeout(this.#timer)
    this.#begin()
    this.#settle()
  }

  /**
   * Resolves once a page has begun its first read, the pages are over, `signal` aborts, or `withinMs` have passed: a download held behind a page that is
   * not coming must not wait for it for good. Never rejects, and leaves no timer or listener behind.
   */
  async began (signal?: AbortSignal, withinMs: number = PAGE_FIRST_READ_MS): Promise<void> {
    if (signal?.aborted === true) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let leave: () => void = () => {}
    const ended = new Promise<void>((resolve) => {
      leave = () => { resolve() }
      timer = setTimeout(leave, withinMs)
      signal?.addEventListener('abort', leave, { once: true })
    })
    try {
      await Promise.race([this.begun, ended])
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', leave)
    }
  }
}
