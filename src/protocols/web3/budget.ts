// One byte budget over everything the mounts of a client keep. Each entry says how many bytes it holds and how to forget them; once the total is
// past the budget, the entry used least recently goes first, whichever mount holds it. The one just added is never the one dropped.

interface Held {
  readonly bytes: number
  readonly drop: () => void
}

export class ByteBudget {
  private readonly entries = new Map<object, Held>()
  private total = 0

  constructor (readonly maxBytes: number) {}

  /** The bytes counted now. */
  get held (): number {
    return this.total
  }

  /** Counts `bytes` held by `holder` as the most recently used, and drops what was used longest ago until the total fits. `drop` runs once for an entry that is dropped, and not for one that is removed. */
  add (holder: object, bytes: number, drop: () => void): void {
    this.entries.set(holder, { bytes, drop })
    this.total += bytes
    for (const [oldest, entry] of this.entries) {
      if (this.total <= this.maxBytes) break
      if (oldest === holder) continue
      this.entries.delete(oldest)
      this.total -= entry.bytes
      entry.drop()
    }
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
}
