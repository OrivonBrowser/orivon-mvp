// Whether the pages of an app served live are still reading their files, so that the download kept beside them knows
// when it has stopped being in their way.

/** How long, with no read waiting for its answer, before the pages count as gone quiet. */
export const PAGE_QUIET_MS = 3_000

export class PageReads {
  #waiting = 0
  #timer: ReturnType<typeof setTimeout> | undefined
  #settle: () => void = () => {}

  /** Settles once a read has been answered and `PAGE_QUIET_MS` then passed with none waiting. Never rejects, and never settles for an app no page has read. */
  readonly quiet = new Promise<void>((resolve) => { this.#settle = resolve })

  /** Counts `read` as one a page waits on until it is answered or fails. */
  async during<T> (read: () => Promise<T>): Promise<T> {
    this.#waiting += 1
    clearTimeout(this.#timer)
    try {
      return await read()
    } finally {
      this.#waiting -= 1
      if (this.#waiting === 0) this.#timer = setTimeout(this.#settle, PAGE_QUIET_MS)
    }
  }
}
