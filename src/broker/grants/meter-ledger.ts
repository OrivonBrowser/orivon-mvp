// How much of a metered group each holder has used today. Apart from CodeGrantLedger, which holds what the person agreed to: a count
// changes with every call, and a grant's listeners (the site info, the Uses page) must not be woken for each one.

import { parsePrincipal } from '../policy/principal.js'
import type { Principal } from '../policy/principal.js'
import { isPersistableOrigin } from '../policy/origin.js'
import { originHash } from './origin-hash.js'
import { MAX_METER_ROWS_PER_PRINCIPAL, MAX_ROOT_ROWS_PER_PRINCIPAL } from './meter-storage.js'
import type { MeterRow, MeterStorage } from './meter-storage.js'

export interface MeterLedgerOptions {
  /** Absent, nothing is written: the ledger of a private window. */
  readonly storage?: MeterStorage | undefined
  readonly now: () => number
}

/** What a principal has used of one group today, and how many of its calls were refused for it. */
export interface MeterReading {
  readonly principal: Principal
  readonly code: string
  readonly group: string
  readonly used: number
  readonly refused: number
}

/** What one root has spent of one group through a holder today: the root by its hash, as the holder's file names it. */
export interface MeterRootReading {
  readonly principal: Principal
  readonly code: string
  readonly group: string
  readonly root: string
  readonly used: number
}

interface Count {
  day: string
  used: number
  refused: number
  /** The hash of the root this counts, when it is what a root spent through the principal rather than the principal's own total. */
  root?: string
}

const pad = (value: number): string => String(value).padStart(2, '0')

/** The local calendar day of a moment, `YYYY-MM-DD`: a budget's day ends at the person's midnight, whatever zone they are in. */
export function localDay (ms: number): string {
  const date = new Date(ms)
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const keyOf = (code: string, group: string, root?: string): string => root === undefined ? `${code}\n${group}` : `${code}\n${group}\n${root}`

export class MeterLedger {
  readonly #storage: MeterStorage | undefined
  readonly #now: () => number
  /** Each principal's counts, read from the storage on first touch. */
  readonly #principals = new Map<Principal, Map<string, Count>>()

  constructor (options: MeterLedgerOptions) {
    this.#storage = options.storage
    this.#now = options.now
  }

  /** What `principal` has used of the group since local midnight. */
  used (principal: Principal, code: string, group: string): number {
    return this.#count(principal, code, group)?.used ?? 0
  }

  /** What `root`, the origin that started the calls, has spent through `principal` of the group since local midnight: a part of `used`, never listed by `today`. */
  usedForRoot (principal: Principal, code: string, group: string, root: string): number {
    return this.#count(principal, code, group, originHash(root))?.used ?? 0
  }

  /** How many of the calls of the group were refused for a spent budget today. Kept in memory: a restart is a fresh count of refusals. */
  refused (principal: Principal, code: string, group: string): number {
    return this.#count(principal, code, group)?.refused ?? 0
  }

  /**
   * Adds what a call used, to the principal's total and, for a call that served `root`, to what that root spent through the principal.
   * An amount that is no whole number of at least zero adds nothing; a disk that refuses the write loses nothing from memory.
   */
  add (principal: Principal, code: string, group: string, amount: number, root?: string): void {
    if (!Number.isSafeInteger(amount) || amount < 0) return
    const targets = root === undefined ? [undefined] : [undefined, originHash(root)]
    for (const target of targets) {
      const count = this.#today(principal, code, group, target)
      count.used = Math.min(Number.MAX_SAFE_INTEGER, count.used + amount)
    }
    this.#persist(principal)
  }

  refuse (principal: Principal, code: string, group: string): void {
    this.#today(principal, code, group).refused += 1
  }

  /** Takes back one refusal of today: the call it was counted for went on after all. It never goes below none. */
  unrefuse (principal: Principal, code: string, group: string): void {
    const count = this.#count(principal, code, group)
    if (count !== undefined && count.refused > 0) count.refused -= 1
  }

  /** Everything counted for `principal`, in memory and on disk. */
  forget (principal: Principal): void {
    this.#principals.delete(principal)
    try {
      this.#storage?.delete(principal)
    } catch {
      // A count left on disk is read again with the day it is for, and ends with that day.
    }
  }

  /** Every count of today, for every principal in memory or on disk, with the calls refused. The counts of roots are not among them: they are for the browser's own check. */
  today (): readonly MeterReading[] {
    const readings: MeterReading[] = []
    const day = localDay(this.#now())
    for (const principal of this.#everyone()) {
      for (const [key, count] of this.#counts(principal)) {
        if (count.day !== day || count.root !== undefined) continue
        const [code, group] = key.split('\n') as [string, string]
        readings.push({ principal, code, group, used: count.used, refused: count.refused })
      }
    }
    return readings
  }

  /**
   * What each root has spent through a holder today, for the browser's own report: the holder, the code and group, the hash of the root (never the
   * root itself) and the use. The totals are `today()`'s.
   */
  rootsToday (): readonly MeterRootReading[] {
    const readings: MeterRootReading[] = []
    const day = localDay(this.#now())
    for (const principal of this.#everyone()) {
      for (const [key, count] of this.#counts(principal)) {
        if (count.day !== day || count.root === undefined) continue
        const [code, group] = key.split('\n') as [string, string]
        readings.push({ principal, code, group, root: count.root, used: count.used })
      }
    }
    return readings
  }

  /** Every principal with a count in memory or on disk. */
  #everyone (): ReadonlySet<Principal> {
    let stored: readonly Principal[] = []
    try {
      stored = this.#storage?.listPrincipals() ?? []
    } catch {
      stored = []
    }
    return new Set<Principal>([...this.#principals.keys(), ...stored])
  }

  #counts (principal: Principal): Map<string, Count> {
    const held = this.#principals.get(principal)
    if (held !== undefined) return held
    const counts = new Map<string, Count>()
    this.#principals.set(principal, counts)
    let rows: readonly MeterRow[] = []
    try {
      rows = this.#storage?.read(principal) ?? []
    } catch {
      rows = []
    }
    for (const row of rows) counts.set(keyOf(row.code, row.group, row.root), { day: row.day, used: row.used, refused: 0, ...(row.root === undefined ? {} : { root: row.root }) })
    return counts
  }

  /** The count of today, or undefined when there is none yet (or only an earlier day's). */
  #count (principal: Principal, code: string, group: string, root?: string): Count | undefined {
    const count = this.#counts(principal).get(keyOf(code, group, root))
    return count?.day === localDay(this.#now()) ? count : undefined
  }

  /** The count of today, made if there is none: an earlier day's count is replaced. */
  #today (principal: Principal, code: string, group: string, root?: string): Count {
    const counts = this.#counts(principal)
    const held = this.#count(principal, code, group, root)
    if (held !== undefined) return held
    const key = keyOf(code, group, root)
    if (root !== undefined && !counts.has(key)) this.#makeRoom(counts)
    const fresh: Count = { day: localDay(this.#now()), used: 0, refused: 0, ...(root === undefined ? {} : { root }) }
    counts.set(key, fresh)
    return fresh
  }

  /** Before a new root is counted: the counts of earlier days go, then the oldest, so the roots held stay at the cap they are stored under. */
  #makeRoom (counts: Map<string, Count>): void {
    const day = localDay(this.#now())
    const roots = [...counts].filter(([, count]) => count.root !== undefined)
    if (roots.length < MAX_ROOT_ROWS_PER_PRINCIPAL) return
    for (const [key, count] of roots) if (count.day !== day) counts.delete(key)
    const current = roots.filter(([, count]) => count.day === day)
    if (current.length >= MAX_ROOT_ROWS_PER_PRINCIPAL) counts.delete(current[0]![0])
  }

  #persist (principal: Principal): void {
    const parsed = parsePrincipal(principal)
    if (this.#storage === undefined || parsed === null || parsed.kind === 'internal') return
    if (parsed.kind !== 'extension' && !isPersistableOrigin(parsed.origin)) return
    const day = localDay(this.#now())
    const totals: MeterRow[] = []
    const roots: MeterRow[] = []
    for (const [key, count] of this.#counts(principal)) {
      if (count.day !== day) continue
      const [code, group] = key.split('\n') as [string, string]
      if (count.root === undefined) totals.push({ code, group, day, used: count.used })
      else roots.push({ code, group, day, used: count.used, root: count.root })
    }
    try {
      if (totals.length + roots.length === 0) this.#storage.delete(principal)
      else this.#storage.write(principal, [...totals.slice(0, MAX_METER_ROWS_PER_PRINCIPAL), ...roots.slice(-MAX_ROOT_ROWS_PER_PRINCIPAL)])
    } catch {
      // The count is kept in memory; the next call writes it again.
    }
  }
}
