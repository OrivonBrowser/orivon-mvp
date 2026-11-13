// What one mount remembers: an answer or a contract per key, shared by the reads that ask for it while it is under way. The work runs for as
// long as some caller waits for it. A failure is forgotten so the next read asks again, and what is kept goes, the one used longest ago first,
// when the memo holds too many entries or bytes, or when the budget it shares with the other mounts is spent.

import type { ByteBudget } from './budget.js'
import { Web3Error } from './errors.js'
import { LIMITS } from './limits.js'

interface Entry<T> {
  readonly promise: Promise<T>
  readonly work: AbortController
  /** The callers still waiting for the work to end. */
  waiting: number
  settled: boolean
  /** What the entry costs once it holds a value: the value's bytes, its key and the objects that hold them. */
  bytes: number
}

export class Memo<T> {
  private readonly entries = new Map<string, Entry<T>>()
  private bytes = 0

  constructor (
    private readonly maxEntries: number,
    private readonly maxBytes: number = Infinity,
    private readonly sizeOf: (value: T) => number = () => 0,
    private readonly budget?: ByteBudget
  ) {}

  /**
   * The value of `key`, made by `make` once. `make` is given the signal of the work, which fires when no caller waits for it any more
   * or the memo is cleared. A caller whose `caller` signal fires stops waiting with `aborted`; the work goes on for the others.
   */
  get (key: string, caller: AbortSignal, make: (work: AbortSignal) => Promise<T>): Promise<T> {
    if (caller.aborted) return Promise.reject(new Web3Error('aborted'))
    let entry = this.entries.get(key)
    if (entry === undefined) entry = this.begin(key, make)
    else if (entry.settled) this.touch(key, entry)
    return this.wait(key, entry, caller)
  }

  /** Forgets every entry and ends the work still under way. */
  clear (): void {
    for (const entry of this.entries.values()) {
      this.budget?.remove(entry)
      if (!entry.settled) entry.work.abort()
    }
    this.entries.clear()
    this.bytes = 0
  }

  private begin (key: string, make: (work: AbortSignal) => Promise<T>): Entry<T> {
    const work = new AbortController()
    const entry: Entry<T> = { promise: make(work.signal), work, waiting: 0, settled: false, bytes: 0 }
    this.entries.set(key, entry)
    entry.promise.then(
      (value) => {
        entry.settled = true
        if (this.entries.get(key) !== entry) return
        entry.bytes = this.sizeOf(value) + key.length * 2 + LIMITS.entryBytes
        this.bytes += entry.bytes
        this.budget?.add(entry, entry.bytes, () => { this.forget(key, entry) })
        this.trim(key)
      },
      () => {
        entry.settled = true
        if (this.entries.get(key) === entry) this.entries.delete(key)
      }
    )
    this.trim(key)
    return entry
  }

  private wait (key: string, entry: Entry<T>, caller: AbortSignal): Promise<T> {
    entry.waiting++
    return new Promise<T>((resolve, reject) => {
      let waiting = true
      const done = (): boolean => {
        if (!waiting) return false
        waiting = false
        caller.removeEventListener('abort', leave)
        entry.waiting--
        return true
      }
      const leave = (): void => {
        if (!done()) return
        reject(new Web3Error('aborted'))
        if (entry.waiting > 0 || entry.settled) return
        entry.work.abort()
        if (this.entries.get(key) === entry) this.entries.delete(key)
      }
      caller.addEventListener('abort', leave, { once: true })
      entry.promise.then(
        (value) => { if (done()) resolve(value) },
        (error: unknown) => { if (done()) reject(error) }
      )
    })
  }

  /** Marks a kept entry as the most recently used, here and in the budget. */
  private touch (key: string, entry: Entry<T>): void {
    this.entries.delete(key)
    this.entries.set(key, entry)
    this.budget?.use(entry)
  }

  /** The budget dropped the entry: it is no longer held here. */
  private forget (key: string, entry: Entry<T>): void {
    if (this.entries.get(key) !== entry) return
    this.entries.delete(key)
    this.bytes -= entry.bytes
  }

  private trim (keep: string): void {
    for (const [oldest, entry] of this.entries) {
      if (this.entries.size <= this.maxEntries && this.bytes <= this.maxBytes) break
      if (oldest === keep) continue
      this.bytes -= entry.bytes
      this.entries.delete(oldest)
      this.budget?.remove(entry)
    }
  }
}
