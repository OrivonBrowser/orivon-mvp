// What one mount remembers: an answer or a contract per key, shared by the reads that ask for it while it is under way. A failure is
// forgotten so the next read asks again, and the oldest entries go first once there are too many or they hold too many bytes.

export class Memo<T> {
  private readonly entries = new Map<string, { readonly promise: Promise<T>, bytes: number }>()
  private bytes = 0

  constructor (
    private readonly maxEntries: number,
    private readonly maxBytes: number = Infinity,
    private readonly sizeOf: (value: T) => number = () => 0
  ) {}

  get (key: string, make: () => Promise<T>): Promise<T> {
    const known = this.entries.get(key)
    if (known !== undefined) return known.promise
    const entry = { promise: make(), bytes: 0 }
    this.entries.set(key, entry)
    entry.promise.then(
      (value) => {
        if (this.entries.get(key) !== entry) return
        entry.bytes = this.sizeOf(value)
        this.bytes += entry.bytes
        this.trim(key)
      },
      () => { if (this.entries.get(key) === entry) this.entries.delete(key) }
    )
    this.trim(key)
    return entry.promise
  }

  clear (): void {
    this.entries.clear()
    this.bytes = 0
  }

  private trim (keep: string): void {
    for (const [oldest, entry] of this.entries) {
      if (this.entries.size <= this.maxEntries && this.bytes <= this.maxBytes) break
      if (oldest === keep) continue
      this.bytes -= entry.bytes
      this.entries.delete(oldest)
    }
  }
}
