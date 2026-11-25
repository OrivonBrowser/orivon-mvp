// What the host remembers of the IPNS names the node keeps findable: the signed record each read proved, for a moment, and the one book of which names
// are kept for which principal (the reads of a page) and for which site (a `namePut` with `every`). Pure data and decisions, with the clock handed in: the I/O is `ipns-keeping.ts`.
// See DESIGN.md for the bounds and why they are what they are.

import type { VerifiedIpnsRecord } from '../ipfs/ipns.js'
import { MAX_SITE_KEPT } from './keep-protocol.js'

/** The most names the reads of one principal keep alive at once; reading a ninth drops the one read longest ago. */
export const MAX_KEPT_PER_PRINCIPAL = 8
/** The most names kept alive in all. The node keeps 32 records for every caller of its port, so the rest stay free for whatever else uses it. */
export const MAX_KEPT_NAMES = 24
/** How often, in seconds, the node puts a kept record again, and so the soonest a name already put at the same sequence is put once more. Peers keep a record a day or two, and a put walks the network. */
export const KEPT_PUT_EVERY_SECONDS = 12 * 60 * 60
/** The records the node holds for every caller of its port, which every site's names and every read share. */
export const NODE_KEPT_RECORDS = 256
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
  /** The record of `sequence` as its key signed it, when it is known: what a site's keep needs to put it again after the node restarts. */
  bytes: Uint8Array | undefined
  /** The principals whose reads keep it. */
  readonly by: Set<string>
  /** The sites that keep it, by key scope, and the seconds each wants between two puts. */
  readonly sites: Map<string, number>
}

export interface KeptLimits {
  readonly perPrincipal: number
  readonly total: number
  readonly putEveryMs: number
}

export interface SiteLimits {
  readonly perSite: number
  readonly nodeCap: number
}

export const KEPT_LIMITS: KeptLimits = { perPrincipal: MAX_KEPT_PER_PRINCIPAL, total: MAX_KEPT_NAMES, putEveryMs: KEPT_PUT_EVERY_SECONDS * 1000 }
export const SITE_LIMITS: SiteLimits = { perSite: MAX_SITE_KEPT, nodeCap: NODE_KEPT_RECORDS }

/** A name a site keeps, as the book lists it. */
export interface SiteKeep {
  readonly name: string
  readonly sequence: bigint
  readonly validUntil: number
  readonly every: number
  readonly bytes: Uint8Array | undefined
  /** When the node last took the record, in ms; 0 when it has not. */
  readonly putAt: number
}

/** The names kept for pages and for sites, in one book: a name kept by two principals or two sites is one name and one place in all, and the node holds one record of it, the highest sequence anyone gave. Nothing is written here: what a site keeps is saved by main, and the books of reads are in memory only, as the node's are. */
export class KeptNames {
  private readonly names = new Map<string, Kept>()
  /** Each principal's names, the one read longest ago first. */
  private readonly byPrincipal = new Map<string, string[]>()

  constructor (private readonly limits: KeptLimits = KEPT_LIMITS, private readonly now: () => number = Date.now, private readonly site: SiteLimits = SITE_LIMITS) {}

  /** How many names are kept now. */
  count (): number {
    this.expire()
    return this.names.size
  }

  /** The highest sequence of `name` any keeper gave, or undefined when no one keeps it. */
  highest (name: string): bigint | undefined {
    this.expire()
    return this.names.get(name)?.sequence
  }

  /** The decision for `principal`'s read of `name`, whose record at `sequence` ends at `validUntil` (ms). Never keeps a record that has ended, nor one older than the one kept. `bytes` is that record, kept for the sites that keep the name when it is newer. */
  admit (principal: string, name: string, sequence: bigint, validUntil: number, bytes?: Uint8Array): Admission {
    const now = this.now()
    this.expire()
    if (validUntil <= now) return { put: false, release: [], refused: 'ended' }
    const release: string[] = []
    const mine = this.byPrincipal.get(principal) ?? []
    if (this.names.get(name)?.by.has(principal) !== true && mine.length >= this.limits.perPrincipal && mine[0] !== undefined && this.drop(principal, mine[0])) release.push(mine[0])
    let held = this.names.get(name)
    // Reads keep at most `total` names between them, and the node holds `nodeCap` records whoever keeps them.
    if ((held === undefined || held.by.size === 0) && this.readNames() >= this.limits.total) return { put: false, release, refused: 'full' }
    if (held === undefined) {
      if (this.names.size >= this.site.nodeCap) return { put: false, release, refused: 'full' }
      held = { sequence, validUntil, putAt: 0, taken: false, bytes, by: new Set(), sites: new Map() }
      this.names.set(name, held)
    }
    held.by.add(principal)
    this.byPrincipal.set(principal, [...(this.byPrincipal.get(principal) ?? []).filter((each) => each !== name), name])
    if (sequence < held.sequence) return { put: false, release }
    const newer = sequence > held.sequence
    if (newer) Object.assign(held, { sequence, validUntil, bytes })
    return { put: newer || held.putAt === 0 || now - held.putAt >= this.limits.putEveryMs, release }
  }

  /** Whether `site` may keep `name` put again: a name it keeps already, always; a further one needs room in the site's own count and in the node's records. */
  siteRoom (site: string, name: string): 'ok' | 'site-full' | 'node-full' {
    this.expire()
    if (this.names.get(name)?.sites.has(site) === true) return 'ok'
    if (this.siteNames(site).length >= this.site.perSite) return 'site-full'
    return this.names.has(name) || this.names.size < this.site.nodeCap ? 'ok' : 'node-full'
  }

  /**
   * `site` keeps `name` at `sequence`, to be put again every `every` seconds; the node has taken the record just now. A record put once (no `every`) keeps nothing, but replaces the record
   * of a name that is kept when it is not older. A record older than the one held is not the book's: the name stays at its higher sequence.
   */
  keepSite (site: string, name: string, bytes: Uint8Array, sequence: bigint, validUntil: number, every?: number): void {
    this.expire()
    let held = this.names.get(name)
    if (held === undefined) {
      if (every === undefined) return
      held = { sequence, validUntil, putAt: this.now(), taken: true, bytes, by: new Set(), sites: new Map() }
      this.names.set(name, held)
    } else if (sequence >= held.sequence) {
      Object.assign(held, { sequence, validUntil, bytes, putAt: this.now(), taken: true })
    }
    if (every !== undefined) held.sites.set(site, every)
  }

  /** `site` lets go of `name`: whether it kept it, and whether no one keeps it any more (the node is told to drop it). */
  unkeepSite (site: string, name: string): { readonly kept: boolean, readonly gone: boolean } {
    const held = this.names.get(name)
    if (held === undefined || !held.sites.delete(site)) return { kept: false, gone: false }
    if (held.by.size > 0 || held.sites.size > 0) return { kept: true, gone: false }
    this.names.delete(name)
    return { kept: true, gone: true }
  }

  /** Lets go of everything `site` keeps (the site was deleted); the names no one else keeps are answered, for the node to drop. */
  forgetSite (site: string): string[] {
    return this.siteNames(site).filter((name) => this.unkeepSite(site, name).gone)
  }

  /** The names `site` keeps, with what the book holds of each. */
  siteKeeps (site: string): SiteKeep[] {
    this.expire()
    return this.siteNames(site).map((name) => {
      const held = this.names.get(name) as Kept
      return { name, sequence: held.sequence, validUntil: held.validUntil, every: held.sites.get(site) as number, bytes: held.bytes, putAt: held.putAt }
    })
  }

  /** Every name a site keeps and for which site, with the record the book holds: what is saved, and what is put again once the node starts. */
  everySiteKeep (): { readonly site: string, readonly keep: SiteKeep }[] {
    this.expire()
    return [...this.names.entries()].flatMap(([name, held]) => [...held.sites].map(([site, every]) => ({ site, keep: { name, sequence: held.sequence, validUntil: held.validUntil, every, bytes: held.bytes, putAt: held.putAt } })))
  }

  /** The seconds between puts the keepers of `name` ask for, the shortest: each site's own, and twelve hours for a read. `replace` puts a site's new wish in place of its old one. Undefined when no one keeps it. */
  periodOf (name: string, replace?: { readonly site: string, readonly every: number }): number | undefined {
    const held = this.names.get(name)
    const wishes = [...(held?.sites ?? [])].filter(([site]) => site !== replace?.site).map(([, every]) => every)
    if (held !== undefined && held.by.size > 0) wishes.push(KEPT_PUT_EVERY_SECONDS)
    if (replace !== undefined) wishes.push(replace.every)
    return wishes.length === 0 ? undefined : Math.min(...wishes)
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

  /** Lets go of every name the reads keep, as the switch turned off does; the names no site keeps are answered, for the node to drop. The names sites keep stay. */
  clear (): string[] {
    const gone: string[] = []
    for (const [name, held] of [...this.names]) {
      held.by.clear()
      if (held.sites.size === 0) { this.names.delete(name); gone.push(name) }
    }
    this.byPrincipal.clear()
    return gone
  }

  private siteNames (site: string): string[] {
    return [...this.names].filter(([, held]) => held.sites.has(site)).map(([name]) => name)
  }

  /** How many names the reads of pages keep. */
  private readNames (): number {
    let reads = 0
    for (const held of this.names.values()) if (held.by.size > 0) reads += 1
    return reads
  }

  /** `principal` stops keeping `name` by its reads; true when no one keeps it any more. */
  private drop (principal: string, name: string): boolean {
    const mine = (this.byPrincipal.get(principal) ?? []).filter((each) => each !== name)
    if (mine.length === 0) this.byPrincipal.delete(principal)
    else this.byPrincipal.set(principal, mine)
    const held = this.names.get(name)
    if (held === undefined) return false
    held.by.delete(principal)
    if (held.by.size > 0 || held.sites.size > 0) return false
    this.names.delete(name)
    return true
  }

  /** Drops the names whose record has ended: the node drops them itself and there is nothing to re-put. */
  private expire (): void {
    const now = this.now()
    for (const [name, held] of [...this.names]) {
      if (held.validUntil > now) continue
      held.sites.clear()
      for (const principal of [...held.by]) this.drop(principal, name)
      this.names.delete(name)
    }
  }
}
