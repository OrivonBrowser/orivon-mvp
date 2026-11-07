// What the person said yes to, per caller and content id: the first announce of a folder by a caller is asked about once, and the same caller
// announcing the same bytes again is not asked twice. A yes is for that caller and that content id alone, lasts for the run of the browser, and
// is forgotten when the caller stops announcing the folder, so announcing it again is a new question. It is also for the site as it was: a
// Delete of the site retires its partitions, and a yes given before that is not one any more. Only a yes is kept: a "Not now" leaves the next
// call free to ask.

/** The most yes answers held at once; the oldest goes first. */
export const MAX_YES_ANSWERS = 256

export class YesBook {
  /** Each yes with the retirements the caller's partitions had when it was given. */
  readonly #kept = new Map<string, number>()

  /** Whether `caller` said yes to `cid` and has had no partition retired since: `retirements` is the number now. */
  has (caller: string, cid: string, retirements = 0): boolean {
    return this.#kept.get(keyOf(caller, cid)) === retirements
  }

  remember (caller: string, cid: string, retirements = 0): void {
    const key = keyOf(caller, cid)
    this.#kept.delete(key)
    this.#kept.set(key, retirements)
    for (const oldest of this.#kept.keys()) {
      if (this.#kept.size <= MAX_YES_ANSWERS) break
      this.#kept.delete(oldest)
    }
  }

  /** Forgets the yes `caller` gave for `cid`, as when it stops announcing it. */
  forget (caller: string, cid: string): void {
    this.#kept.delete(keyOf(caller, cid))
  }

  /** Forgets every yes `caller` gave. */
  forgetCaller (caller: string): void {
    for (const key of [...this.#kept.keys()]) if (key.startsWith(`${caller}\n`)) this.#kept.delete(key)
  }

  /** Forgets every yes: cached data was cleared, which took the files they were given for out of the node. */
  clear (): void {
    this.#kept.clear()
  }

  get size (): number {
    return this.#kept.size
  }
}

/** A principal and a content id never hold a newline. */
function keyOf (caller: string, cid: string): string {
  return `${caller}\n${cid}`
}
