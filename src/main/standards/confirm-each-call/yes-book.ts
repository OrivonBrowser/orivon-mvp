// What the person said yes to, per caller, address and standard group: the first call of a "confirm each call" group a caller makes for an address is asked about once, and the same caller making the same
// call again is not asked twice. A yes is for that caller, that address and that standard group alone, lasts for the run of the browser, and is forgotten when cached data is cleared. It is also for the
// site as it was: a Delete of the site retires its partitions, and a yes given before that is not one any more. Only a yes is kept: a "Not now" leaves the next call free to ask.

/** The most yes answers held at once; the oldest goes first. */
export const MAX_YES_ANSWERS = 256

/** `standard:<module code>:<group>`: a yes to a call of a group its standard marks `confirmEachCall`, for that standard and group alone. */
export type YesNetwork = `standard:${string}`

export class YesBook {
  /** For each caller, address and group, the retirements the caller's partitions had when the yes was given. */
  readonly #kept = new Map<string, number>()

  /** Whether `caller` said yes to `address` for `network` and has had no partition retired since: `retirements` is the number now. */
  has (caller: string, address: string, retirements: number, network: YesNetwork): boolean {
    return this.#kept.get(keyOf(caller, address, network)) === retirements
  }

  /** Keeps a yes given when the caller's partitions had been retired `retirements` times. */
  remember (caller: string, address: string, retirements: number, network: YesNetwork): void {
    const key = keyOf(caller, address, network)
    this.#kept.delete(key)
    this.#kept.set(key, retirements)
    for (const oldest of this.#kept.keys()) {
      if (this.#kept.size <= MAX_YES_ANSWERS) break
      this.#kept.delete(oldest)
    }
  }

  /** Forgets every yes: cached data was cleared, which took the files they were given for out of the node. */
  clear (): void {
    this.#kept.clear()
  }

  get size (): number {
    return this.#kept.size
  }
}

/** A principal, an address and a network name never hold a newline. */
function keyOf (caller: string, address: string, network: YesNetwork): string {
  return `${caller}\n${address}\n${network}`
}
