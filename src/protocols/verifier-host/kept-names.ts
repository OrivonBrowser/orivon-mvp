// What the host remembers of the IPNS names the node keeps findable: the signed record each read proved, for a moment, and the book of which names
// are kept for which principal (the reads of a page). Pure data and decisions, with the clock handed in: the I/O is `ipns-keeping.ts`.
// See DESIGN.md for the bounds and why they are what they are.

import type { VerifiedIpnsRecord } from '../ipfs/ipns.js'

/** The most names the reads of one principal keep alive at once; reading a ninth drops the one read longest ago. */
export const MAX_KEPT_PER_PRINCIPAL = 8
/** The most names kept alive in all. The node keeps 32 records for every caller of its port, so the rest stay free for whatever else uses it. */
export const MAX_KEPT_NAMES = 24
/** How often, in seconds, the node puts a kept record again, and so the soonest a name already put at the same sequence is put once more. Peers keep a record a day or two, and a put walks the network. */
export const KEPT_PUT_EVERY_SECONDS = 12 * 60 * 60
/** How many verified records the host remembers for a read to take. */
const REMEMBERED_RECORDS = 32

/** The newest record each recent read proved, held in memory only for the read that is about to ask for it. */
export class RecentRecords {
  private readonly records = new Map<string, VerifiedIpnsRecord>()

  constructor (private readonly now: () => number = Date.now) {}

  add (record: VerifiedIpnsRecord): void {
    const held = this.records.get(record.key)
    if (held !== undefined && held.sequence > record.sequence) return
    this.records.delete(record.key)
    this.records.set(record.key, record)
    if (this.records.size > REMEMBERED_RECORDS) this.records.delete(this.records.keys().next().value as string)
  }

  /** The record proved for `key` at exactly `sequence`, when it has not ended. */
  take (key: string, sequence: bigint): VerifiedIpnsRecord | undefined {
    const record = this.records.get(key)
    return record !== undefined && record.sequence === sequence && record.validUntil > this.now() ? record : undefined
  }
}

/** What to do about a name a principal's read proved: put its record to the node (`put`), let go of the names that gave way (`release`), or why it is not kept. */
export interface Admission {
  readonly put: boolean
  readonly release: readonly string[]
  readonly refused?: 'ended' | 'full'
}

interface Kept {
  sequence: bigint
  /** When the record ends, in ms. */
  validUntil: number
  /** When the node last took it, in ms; 0 when it has not, or when the last try failed. */
  putAt: number
  /** Whether the node ever took it. */
  taken: boolean
  /** The principals whose reads keep it. */
  readonly by: Set<string>
}

export interface KeptLimits {
  readonly perPrincipal: number
  readonly total: number
  readonly putEveryMs: number
}

export const KEPT_LIMITS: KeptLimits = { perPrincipal: MAX_KEPT_PER_PRINCIPAL, total: MAX_KEPT_NAMES, putEveryMs: KEPT_PUT_EVERY_SECONDS * 1000 }

/** The names kept for pages, in one book: a name two principals read is one name and one place in all, and the node holds one record of it, the highest sequence anyone proved. Nothing is written here: the book of reads is in memory only, as the node's is. */
export class KeptNames {
  private readonly names = new Map<string, Kept>()
  /** Each principal's names, the one read longest ago first. */
  private readonly byPrincipal = new Map<string, string[]>()

  constructor (private readonly limits: KeptLimits = KEPT_LIMITS, private readonly now: () => number = Date.now) {}

  /** How many names are kept now. */
  count (): number {
    this.expire()
    return this.names.size
  }

  /** The decision for `principal`'s read of `name`, whose record at `sequence` ends at `validUntil` (ms). Never keeps a record that has ended, nor one older than the one kept. */
  admit (principal: string, name: string, sequence: bigint, validUntil: number): Admission {
    const now = this.now()
    this.expire()
    if (validUntil <= now) return { put: false, release: [], refused: 'ended' }
    const release: string[] = []
    const mine = this.byPrincipal.get(principal) ?? []
    if (this.names.get(name)?.by.has(principal) !== true && mine.length >= this.limits.perPrincipal && mine[0] !== undefined && this.drop(principal, mine[0])) release.push(mine[0])
    let held = this.names.get(name)
    // Reads keep at most `total` names between them.
    if (held === undefined) {
      if (this.names.size >= this.limits.total) return { put: false, release, refused: 'full' }
      held = { sequence, validUntil, putAt: 0, taken: false, by: new Set() }
      this.names.set(name, held)
    }
    held.by.add(principal)
    this.byPrincipal.set(principal, [...(this.byPrincipal.get(principal) ?? []).filter((each) => each !== name), name])
    if (sequence < held.sequence) return { put: false, release }
    const newer = sequence > held.sequence
    if (newer) Object.assign(held, { sequence, validUntil })
    return { put: newer || held.putAt === 0 || now - held.putAt >= this.limits.putEveryMs, release }
  }

  /** The node took `name`'s record at `sequence`. */
  taken (name: string, sequence: bigint): void {
    const held = this.names.get(name)
    if (held === undefined || held.sequence !== sequence) return
    held.putAt = this.now()
    held.taken = true
  }

  /** The node did not take `name`'s record: the next read tries again, and a name the node never took holds no place for a read. */
  failed (name: string): void {
    const held = this.names.get(name)
    if (held === undefined) return
    held.putAt = 0
    if (!held.taken) for (const principal of [...held.by]) this.drop(principal, name)
  }

  /** Lets go of everything `principal` kept by its reads (the site was deleted); the names no one else keeps are answered, for the node to drop. */
  forgetPrincipal (principal: string): string[] {
    return (this.byPrincipal.get(principal) ?? []).filter((name) => this.drop(principal, name))
  }

  /** Lets go of every name the reads keep, as the switch turned off does; the names are answered, for the node to drop. */
  clear (): string[] {
    const gone = [...this.names.keys()]
    this.names.clear()
    this.byPrincipal.clear()
    return gone
  }

  /** `principal` stops keeping `name` by its reads; true when no one keeps it any more. */
  private drop (principal: string, name: string): boolean {
    const mine = (this.byPrincipal.get(principal) ?? []).filter((each) => each !== name)
    if (mine.length === 0) this.byPrincipal.delete(principal)
    else this.byPrincipal.set(principal, mine)
    const held = this.names.get(name)
    if (held === undefined) return false
    held.by.delete(principal)
    if (held.by.size > 0) return false
    this.names.delete(name)
    return true
  }

  /** Drops the names whose record has ended: the node drops them itself and there is nothing to re-put. */
  private expire (): void {
    const now = this.now()
    for (const [name, held] of [...this.names]) {
      if (held.validUntil > now) continue
      for (const principal of [...held.by]) this.drop(principal, name)
      this.names.delete(name)
    }
  }
}
