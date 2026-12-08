// What the person said yes to, per caller, content id and network: the first announce of a folder by a caller is asked about once, and the same caller
// announcing the same bytes again is not asked twice. A yes is for that caller, that content id and that network alone (a yes to IPFS is not one to Swarm), lasts for the run of the browser, and
// is forgotten when the caller stops announcing the folder, so announcing it again is a new question. It is also for the site as it was: a
// Delete of the site retires its partitions, and a yes given before that is not one any more. Only a yes is kept: a "Not now" leaves the next
// call free to ask. A yes given on a sheet that named a pinning service also covers announcing without one, but a yes given without one does
// not cover a service: the person was never told a copy would be kept there.

/** The most yes answers held at once; the oldest goes first. */
export const MAX_YES_ANSWERS = 256

/**
 * The network a yes was given for. `swarm-own` is Swarm through the node the person named: a yes given for the browser's own node is not one for theirs.
 * `standard:<module code>:<group>` is a yes to a call of a group its standard marks `confirmEachCall`: for that standard and group alone.
 */
export type YesNetwork = 'ipfs' | 'swarm' | 'swarm-own' | `standard:${string}`

interface Kept {
  /** The retirements the caller's partitions had when the yes was given. */
  readonly retirements: number
  /** The services the sheet named; empty for a sheet that named none. */
  readonly services: ReadonlySet<string>
}

export class YesBook {
  readonly #kept = new Map<string, Kept>()

  /**
   * Whether `caller` said yes to `cid` and has had no partition retired since: `retirements` is the number now. `service` is the pinning service
   * a copy would be kept at, or undefined for none: it is covered only by a yes on a sheet that named it.
   */
  has (caller: string, cid: string, retirements = 0, network: YesNetwork = 'ipfs', service?: string): boolean {
    const kept = this.#kept.get(keyOf(caller, cid, network))
    if (kept === undefined || kept.retirements !== retirements) return false
    return service === undefined || kept.services.has(service)
  }

  /** Keeps a yes given on a sheet that named `service`, or none. A yes already kept for the same retirements keeps the services it covers. */
  remember (caller: string, cid: string, retirements = 0, network: YesNetwork = 'ipfs', service?: string): void {
    const key = keyOf(caller, cid, network)
    const before = this.#kept.get(key)
    const services = new Set(before?.retirements === retirements ? before.services : [])
    if (service !== undefined) services.add(service)
    this.#kept.delete(key)
    this.#kept.set(key, { retirements, services })
    for (const oldest of this.#kept.keys()) {
      if (this.#kept.size <= MAX_YES_ANSWERS) break
      this.#kept.delete(oldest)
    }
  }

  /** Forgets the yes `caller` gave for `cid`, as when it stops announcing it. */
  forget (caller: string, cid: string, network: YesNetwork = 'ipfs'): void {
    this.#kept.delete(keyOf(caller, cid, network))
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

/** A principal, a content id and a network name never hold a newline. */
function keyOf (caller: string, cid: string, network: YesNetwork): string {
  return `${caller}\n${cid}\n${network}`
}
