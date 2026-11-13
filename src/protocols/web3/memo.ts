// What one mount remembers: an answer or a contract per key, shared by the reads that ask for it while it is under way. The work belongs to its
// readers and not to the one that started it: it goes on for as long as one waits, is parked for a grace period when the last has left, and is
// continued by a read that arrives in that period, sending nothing while it is parked. A failure is forgotten so the next read asks again, and
// what is kept goes, the one used longest ago first, when the memo holds too many entries or bytes, or when the budget it shares with the other
// mounts is spent.

import type { ByteBudget } from './budget.js'
import { Web3Error } from './errors.js'
import { LIMITS } from './limits.js'

/** What a reader that waits for shared work brings to it: its `via`, and a signal that fires when it stops waiting. */
export interface Turn<V> {
  readonly via: V
  readonly left: AbortSignal
}

/** Waits until a reader waits for the work, and gives the newest. Rejects `aborted` once the work has been told to stop. */
export type Turns<V> = () => Promise<Turn<V>>

interface Reader<V> {
  readonly via: V
  readonly left: AbortController
}

interface Entry<T, V> {
  readonly promise: Promise<T>
  readonly work: AbortController
  /** The readers still waiting for the work to end, in the order they came. */
  readonly readers: Reader<V>[]
  /** The calls of `Turns` that wait for a reader to come. */
  readonly wakers: (() => void)[]
  /** Set while the last reader has left and the work is parked. */
  timer: ReturnType<typeof setTimeout> | undefined
  settled: boolean
  /** What the entry costs once it holds a value: the value's bytes, its key and the objects that hold them. */
  bytes: number
  value: T | undefined
}

export interface MemoOptions<T> {
  /** Gives up the bytes of a kept value that it can do without and keeps what places it holds, when the budget needs the room before it drops anything. */
  readonly shed?: (value: T) => void
  /** Milliseconds a parked work is kept; `LIMITS.workGraceMs` by default. */
  readonly graceMs?: number
  /** How many works are parked at once; `LIMITS.parkedWorks` by default. */
  readonly maxParked?: number
}

export class Memo<T, V = undefined> {
  private readonly entries = new Map<string, Entry<T, V>>()
  /** The works with no reader and the key each is kept under, the one parked longest ago first. */
  private readonly parked = new Map<Entry<T, V>, string>()
  private readonly graceMs: number
  private readonly maxParked: number
  private bytes = 0

  constructor (
    private readonly maxEntries: number,
    private readonly maxBytes: number = Infinity,
    private readonly sizeOf: (value: T) => number = () => 0,
    private readonly budget?: ByteBudget,
    private readonly options: MemoOptions<T> = {}
  ) {
    this.graceMs = options.graceMs ?? LIMITS.workGraceMs
    this.maxParked = options.maxParked ?? LIMITS.parkedWorks
  }

  /**
   * The value of `key`, made by `make` once. `make` is given the signal of the work, which fires when no caller has waited for it for the grace period
   * or the memo is cleared, and `turns`, by which the work asks for the `via` of a caller that waits for it now: what it sends while it is parked is sent
   * only once one does. A caller whose `caller` signal fires stops waiting with `aborted`; the work goes on for the others, and for a while for none.
   */
  get (key: string, caller: AbortSignal, make: (work: AbortSignal, turns: Turns<V>) => Promise<T>, via?: V): Promise<T> {
    if (caller.aborted) return Promise.reject(new Web3Error('aborted'))
    let entry = this.entries.get(key)
    if (entry === undefined) entry = this.begin(key, make)
    else if (entry.settled) this.touch(key, entry)
    return this.wait(key, entry, caller, via as V)
  }

  /** Counts the value kept under `key` for what it holds now: a body read on since it was kept costs more, one that gave bytes up costs less. */
  measure (key: string): void {
    const entry = this.entries.get(key)
    if (entry?.value === undefined) return
    const bytes = this.costOf(key, entry.value)
    this.bytes += bytes - entry.bytes
    entry.bytes = bytes
    this.trim(key)
    this.budget?.resize(entry, bytes)
  }

  /** Forgets every entry and ends the work still under way. */
  clear (): void {
    for (const entry of this.entries.values()) {
      this.budget?.remove(entry)
      this.stop(entry)
    }
    this.entries.clear()
    this.parked.clear()
    this.bytes = 0
  }

  private costOf (key: string, value: T): number {
    return this.sizeOf(value) + key.length * 2 + LIMITS.entryBytes
  }

  private begin (key: string, make: (work: AbortSignal, turns: Turns<V>) => Promise<T>): Entry<T, V> {
    const work = new AbortController()
    const readers: Reader<V>[] = []
    const wakers: (() => void)[] = []
    const turns: Turns<V> = async () => {
      for (;;) {
        if (work.signal.aborted) throw new Web3Error('aborted')
        const reader = readers[readers.length - 1]
        if (reader !== undefined) return { via: reader.via, left: reader.left.signal }
        await new Promise<void>((resolve) => { wakers.push(resolve) })
      }
    }
    const entry: Entry<T, V> = { promise: make(work.signal, turns), work, readers, wakers, timer: undefined, settled: false, bytes: 0, value: undefined }
    this.entries.set(key, entry)
    entry.promise.then(
      (value) => {
        entry.settled = true
        this.unpark(entry)
        if (this.entries.get(key) !== entry) return
        entry.value = value
        entry.bytes = this.costOf(key, value)
        this.bytes += entry.bytes
        // This memo's own bound first: what it has to let go of for itself is not asked of the mounts that share the budget.
        this.trim(key)
        this.budget?.add(entry, entry.bytes, () => { this.forget(key, entry) }, this.options.shed === undefined ? undefined : () => this.shed(key, entry))
      },
      () => {
        entry.settled = true
        this.unpark(entry)
        if (this.entries.get(key) === entry) this.entries.delete(key)
      }
    )
    this.trim(key)
    return entry
  }

  private wait (key: string, entry: Entry<T, V>, caller: AbortSignal, via: V): Promise<T> {
    const reader: Reader<V> = { via, left: new AbortController() }
    entry.readers.push(reader)
    this.unpark(entry)
    this.wake(entry)
    return new Promise<T>((resolve, reject) => {
      let waiting = true
      const done = (): boolean => {
        if (!waiting) return false
        waiting = false
        caller.removeEventListener('abort', leave)
        entry.readers.splice(entry.readers.indexOf(reader), 1)
        reader.left.abort()
        return true
      }
      const leave = (): void => {
        if (!done()) return
        reject(new Web3Error('aborted'))
        if (entry.readers.length === 0 && !entry.settled) this.park(key, entry)
      }
      caller.addEventListener('abort', leave, { once: true })
      entry.promise.then(
        (value) => { if (done()) resolve(value) },
        (error: unknown) => { if (done()) reject(error) }
      )
    })
  }

  /** No reader waits for the work: it is kept for the grace period, sending nothing, and stopped when none has come by then. */
  private park (key: string, entry: Entry<T, V>): void {
    entry.timer = setTimeout(() => { this.abandon(key, entry) }, this.graceMs)
    entry.timer.unref?.()
    this.parked.set(entry, key)
    for (const [oldest, oldestKey] of this.parked) {
      if (this.parked.size <= this.maxParked) break
      this.abandon(oldestKey, oldest)
    }
  }

  private unpark (entry: Entry<T, V>): void {
    if (entry.timer !== undefined) clearTimeout(entry.timer)
    entry.timer = undefined
    this.parked.delete(entry)
  }

  private abandon (key: string, entry: Entry<T, V>): void {
    this.unpark(entry)
    if (entry.settled) return
    this.stop(entry)
    if (this.entries.get(key) === entry) this.entries.delete(key)
  }

  /** Tells the work under way to stop, and wakes whatever of it waits for a reader so that it ends. */
  private stop (entry: Entry<T, V>): void {
    this.unpark(entry)
    if (!entry.settled) entry.work.abort()
    this.wake(entry)
  }

  private wake (entry: Entry<T, V>): void {
    for (const wake of entry.wakers.splice(0)) wake()
  }

  /** Marks a kept entry as the most recently used, here and in the budget. */
  private touch (key: string, entry: Entry<T, V>): void {
    this.entries.delete(key)
    this.entries.set(key, entry)
    this.budget?.use(entry)
  }

  /** The budget needs room: the value gives up what it can do without, and the entry costs what is left. */
  private shed (key: string, entry: Entry<T, V>): number {
    if (entry.value === undefined) return entry.bytes
    this.options.shed?.(entry.value)
    const bytes = this.costOf(key, entry.value)
    this.bytes += bytes - entry.bytes
    entry.bytes = bytes
    return bytes
  }

  /** The budget dropped the entry: it is no longer held here. */
  private forget (key: string, entry: Entry<T, V>): void {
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
