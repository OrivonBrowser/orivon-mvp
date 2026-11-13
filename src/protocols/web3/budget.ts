// One byte budget over everything the mounts of a client keep. Each entry says how many bytes it holds and how to forget them; once the total is
// past the budget, the entries used longest ago give up what they can first, then the ones that still hold bytes go, and last the ones that
// are down to what they cannot give up, whichever mount holds them. The one just added is never the one given up or dropped.

interface Held {
  bytes: number
  readonly drop: () => void
  /** Gives up the bytes the entry can do without and keeps its place; answers what the entry costs after. Absent: the entry holds nothing it can spare. */
  readonly shed: (() => number) | undefined
  /** What the entry cost right after it gave bytes up: while it costs no more, it is bare, down to what only a drop frees. Never set for an entry that had nothing to give. */
  bare: number | undefined
}

export class ByteBudget {
  private readonly entries = new Map<object, Held>()
  private total = 0

  constructor (readonly maxBytes: number) {}

  /** The bytes counted now. */
  get held (): number {
    return this.total
  }

  /**
   * Counts `bytes` held by `holder` as the most recently used, and makes the total fit: an entry with a `shed` is asked to give up its bytes, the one
   * used longest ago first, and it stays counted for what is left; then, if the total is still over, the entries used longest ago are dropped, those
   * that still hold bytes before those that were shed, since what a shed entry keeps is small and saves a walk of every chunk. `drop` runs once for
   * an entry that is dropped, and not for one that is removed.
   */
  add (holder: object, bytes: number, drop: () => void, shed?: () => number): void {
    this.entries.set(holder, { bytes, drop, shed, bare: undefined })
    this.total += bytes
    this.fit(holder)
  }

  /** `holder` now costs `bytes`, which it grew or shrank to by itself; counted as used now. */
  resize (holder: object, bytes: number): void {
    const entry = this.entries.get(holder)
    if (entry === undefined) return
    this.entries.delete(holder)
    this.entries.set(holder, entry)
    this.total += bytes - entry.bytes
    entry.bytes = bytes
    this.fit(holder)
  }

  /** Marks `holder` as used now. */
  use (holder: object): void {
    const entry = this.entries.get(holder)
    if (entry === undefined) return
    this.entries.delete(holder)
    this.entries.set(holder, entry)
  }

  /** `holder` let go of its bytes itself. */
  remove (holder: object): void {
    const entry = this.entries.get(holder)
    if (entry === undefined) return
    this.entries.delete(holder)
    this.total -= entry.bytes
  }

  private fit (keep: object): void {
    for (const [holder, entry] of this.entries) {
      if (this.total <= this.maxBytes) return
      if (holder === keep || entry.shed === undefined || this.isBare(entry)) continue
      const left = Math.min(entry.shed(), entry.bytes)
      if (left === entry.bytes) continue
      this.total -= entry.bytes - left
      entry.bytes = left
      entry.bare = left
    }
    for (const spared of [false, true]) {
      for (const [oldest, entry] of this.entries) {
        if (this.total <= this.maxBytes) return
        if (oldest === keep || this.isBare(entry) !== spared) continue
        this.entries.delete(oldest)
        this.total -= entry.bytes
        entry.drop()
      }
    }
  }

  private isBare (entry: Held): boolean {
    return entry.bare !== undefined && entry.bytes <= entry.bare
  }
}
