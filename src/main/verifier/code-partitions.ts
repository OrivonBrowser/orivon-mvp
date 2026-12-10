// What main remembers about the partitions it names for a principal's code (`codePartition`, below): a generation
// per principal and profile, which Delete raises so that what the IPFS node cached under the old name can no longer be asked for, the
// principals that asked the node to keep something, the only ones whose pins Delete has to let go of, the ones that asked it to announce a root,
// the only ones whose announces Delete withdraws, and the ones whose code read Swarm content. All are cleared with the partition salt, because clearing cached data deletes the node's
// database. A record made for a page of another top-level site holds a digest of that site made with the partition salt, so each site's share of a list is counted from the file at the next start. What the file holds that this build does not hold (a record it
// cannot read, one past its room, a key of the file it does not know) is kept as the file has it through every save, until the clear. A
// generation this build cannot read for a principal's key leaves that partition unnamed: naming it from 0 would reuse the name a Delete retired, so
// code storage for that principal fails, and a Delete never writes a lower generation over it. A file that cannot be used as a whole, or is of another
// version, stops code storage for every principal until the clear, for the same reason, whatever the copy beside it and whatever it holds: no zero is made of
// a generation. While it is stopped, what the principals kept cannot be told, so `hasKept`, `hasAnnounced`, `hasRead` and `principalsOf` answer from doubt and a Delete
// or the removal of a profile's storage reports that it could not finish; the Delete's debt is written down in a file of its own (`code-forgets-owed.json`), which is paid at the host's next start. Only a stopped store owes: a
// generation this build cannot read for one principal's key fails that principal's Delete with `PartitionUnnamed` and writes no debt, since a later start cannot name that partition either.

import { createHash } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { partitionOnRoute, partitionStoreKey } from '../../protocols/verifier-host/partition-key.js'
import { isRecord, readStoredFile, setAside } from '../integrations/stored-file.js'
import type { Log, Unusable } from '../integrations/stored-file.js'
import { NO_KEPT, keepsUnreadable, scanKept, writtenList, writtenMembers } from '../integrations/kept-list.js'
import type { KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { addCounts, composeReplacing, countKept, fileText, noteStore, prefixed, withoutNamed, withoutRepeats } from '../integrations/kept-stores.js'
import { createOwedList } from '../integrations/releases-owed.js'
import type { ReleasesOwed } from '../integrations/releases-owed.js'
import { unknownMembers } from '../integrations/unread-rows.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { mirrorSiteOf } from '../route/cookie-mirror/mirror-site.js'
import { TUNNEL_KINDS } from '../route/route-state.js'
import { PROFILES } from '../route/site-partition.js'
import type { Profile } from '../route/site-partition.js'

/** Generations kept at once, the oldest raised dropped first: what a dropped one gives back is blocks the node cached, never a pin, which Delete lets go of first. */
export const MAX_RETIRED_PARTITIONS = 4096
/**
 * Principals the lists of who kept or announced may hold for one top-level site (its origins and the integrations of them; the list of who read holds `MAX_READ_PER_SITE`). Past it the site's next principal is refused (`KeepingFull`) and nothing is
 * dropped: a principal that is let go of is one a Delete of its site can no longer find, so no site's activity may push out a record another site made.
 */
export const MAX_KEEPING_PER_SITE = 4096
/**
 * Principals each of those lists may hold for every site together; past it a new principal is refused whichever site asks. It is a bound on the file, which stops code storage past `MAX_FILE_BYTES` (8 MiB):
 * three lists of this many principals of the longest length a principal may have (200 characters and the two quotes and a comma around it) come to 5.1 MB, and the generations (`MAX_RETIRED_PARTITIONS`, 82 bytes
 * a member) to 0.34 MB, which leaves what the file holds that this build cannot read its room.
 */
export const MAX_KEEPING_TOTAL = 8192
/**
 * Principals the list of those that read Swarm content may hold for one top-level site: a sixteenth of the total, so that a few sites cannot fill it for every other as a share of half would
 * (*provisional*: the figure is not measured against what pages do, and sixteen sites at their share fill the list).
 */
export const MAX_READ_PER_SITE = MAX_KEEPING_TOTAL / 16
/** The share of each list: the principals one top-level site may hold in it. */
const SHARE_OF: Readonly<Record<'kept' | 'announced' | 'read', number>> = { kept: MAX_KEEPING_PER_SITE, announced: MAX_KEEPING_PER_SITE, read: MAX_READ_PER_SITE }
/** The longest principal the host admits after `code:` (200 characters). One longer than 200 - 1 - digits(generation) is refused once Delete has named its partition anew, which refuses a keep and never mixes two names up. */
const MAX_PRINCIPAL = 200
const KEY = /^[0-9a-f]{64}$/
const MAX_GENERATION = 1_000_000_000
const CONTAINERS = ['generations', 'kept', 'announced', 'read'] as const
type Container = typeof CONTAINERS[number]
const FILE_VERSION = 1
const FILE_KEYS: ReadonlySet<string> = new Set(['version', ...CONTAINERS])
const STORE = 'code-partitions'
/** The shared partition and each profile's, for a count over all of a principal's partitions. */
export const EVERY_PARTITION: readonly (Profile | undefined)[] = [undefined, ...PROFILES]
const CODE_PARTITIONS_FILE = 'code-partitions.json'
const CODE_FORGETS_OWED_FILE = 'code-forgets-owed.json'
const WORDS = { area: STORE, what: 'The code partitions' } as const

interface State {
  readonly generations: Map<string, number>
  readonly kept: Set<string>
  /** Principals that asked the node to announce a root: the only ones whose announces a Delete withdraws. */
  readonly announced: Set<string>
  /** Principals whose code read Swarm content, and the pairs a nested call was handed a space of: what a host kept under their partitions goes with them, and Delete retires their partitions too. */
  readonly read: Set<string>
}

/** What the file holds that the state does not: where it stands in each list or object, and the members of the file this build does not know. */
interface Unread {
  readonly layouts: Readonly<Record<Container, KeptLayout>>
  readonly top: string
}

const EMPTY_UNREAD: Unread = { layouts: { generations: NO_KEPT, kept: NO_KEPT, announced: NO_KEPT, read: NO_KEPT }, top: '' }
const emptyState = (): State => ({ generations: new Map(), kept: new Set(), announced: new Set(), read: new Set() })

/** A principal's generation: a member of `generations` whose key is a hash this build makes and whose value is a number it counts to. */
type Generation = readonly [key: string, generation: number]

const generationShape: KeptShape<Generation> = {
  read: (value) => Array.isArray(value) && typeof value[0] === 'string' && KEY.test(value[0]) && typeof value[1] === 'number' && Number.isSafeInteger(value[1]) && value[1] >= 1 && value[1] <= MAX_GENERATION ? [value[0], value[1]] : undefined,
  keyOf: ([key]) => key,
  nameOf: (value) => Array.isArray(value) && typeof value[0] === 'string' ? value[0] : undefined,
  write: ([key, generation]) => `${JSON.stringify(key)}:${String(generation)}`,
  limit: { max: MAX_RETIRED_PARTITIONS, keep: 'last' }
}

/**
 * A principal of the lists of who kept, announced or read. `site` is the digest of the top-level site of the page whose load made the record, set when that is not the site of the principal's own origin: the shares are counted
 * from it after a restart. The digest is made with the partition salt, so a reader of the file who lacks the salt cannot test a candidate site against it, and a Clear, which replaces the salt, leaves none that names the same site.
 * It is as long for a long site as for a short one, so the size of the file stays bounded by its records. A Delete of the site puts `RETIRED_SHARE` in its place in every record that carries it and retires none of them: a record is the
 * principal of the origin that made it (a frame's own origin), which only that origin's Delete retires, so a record stays, in its list's total and in no site's share, until then or a Clear.
 */
interface Keeper {
  readonly principal: string
  readonly site?: string
}

/** The `site` of a record whose site was Deleted. A record's `site` in the file is 16 characters of a digest or this, which no digest is (they are base64url): no site's share counts it, and the total of its list does. */
export const RETIRED_SHARE = '*'
const SHARE = /^(?:[A-Za-z0-9_-]{16}|\*)$/

/** A list of principals this build holds as a set: a principal is a text, or an object that holds it and a site digest; any other entry is kept as written. */
const keepersShape = (max: number): KeptShape<Keeper> => ({
  read: (value) => {
    if (typeof value === 'string') return isKeeper(value) ? { principal: value } : undefined
    if (!isRecord(value)) return undefined
    const { principal, site } = value
    return typeof principal === 'string' && isKeeper(principal) && typeof site === 'string' && SHARE.test(site) ? { principal, site } : undefined
  },
  keyOf: (keeper) => keeper.principal,
  nameOf: (value) => typeof value === 'string' ? value : isRecord(value) && typeof value['principal'] === 'string' ? value['principal'] : undefined,
  write: ({ principal, site }) => site === undefined ? JSON.stringify(principal) : `{"principal":${JSON.stringify(principal)},"site":${JSON.stringify(site)}}`,
  limit: { max, keep: 'last' }
})

const SHAPES = {
  kept: keepersShape(MAX_KEEPING_TOTAL),
  announced: keepersShape(MAX_KEEPING_TOTAL),
  read: keepersShape(MAX_KEEPING_TOTAL)
} as const

/**
 * The partition a principal's code reads and keeps in. A website in a profile has the profile's own, `code:<profile>:<principal>`,
 * so what the same principal stored outside the profile is not what it finds inside it (the storage it is promised there is apart
 * from the rest of browsing); one that follows the default session has `code:<principal>`. Generation 0 is that name; each retirement
 * (a Delete of the site) appends `#<generation>`, which no principal holds, so a name is never another principal's, and what the node
 * cached under the old name can no longer be asked for. The generation belongs to the principal and the profile, so a Delete retires the shared partition and
 * each profile's, and the removal of a profile's storage retires that profile's alone.
 */
export function codePartition (principal: string, generation: number, profile?: Profile): string {
  const named = profile === undefined ? `code:${principal}` : `code:${profile}:${principal}`
  return generation === 0 ? named : `${named}#${String(generation)}`
}

/** Whether a principal is one whose code Delete can forget: a site, or an integration a site offers. */
export function isKeeper (principal: string): boolean {
  if (principal.length > MAX_PRINCIPAL) return false
  const parsed = parsePrincipal(principal)
  return parsed !== null && parsed.kind !== 'internal'
}

/** The origin a principal runs for, or undefined for one that is neither a site nor an integration (an extension runs for no site). */
export function originOfKeeper (principal: string): string | undefined {
  const parsed = parsePrincipal(principal)
  return parsed === null || parsed.kind === 'internal' || parsed.kind === 'extension' ? undefined : parsed.origin
}

/** The sites of the principals counted lately: a count reads every principal of a list, and a site is not worked out from its address each time. */
const SITES = new Map<string, string>()

/** The top-level site a principal's record counts for: the registrable domain of the origin it runs for, or the principal itself when it runs for no origin (an extension). */
export function siteOfKeeper (principal: string): string {
  const known = SITES.get(principal)
  if (known !== undefined) return known
  const origin = originOfKeeper(principal)
  const site = origin === undefined ? principal : mirrorSiteOf(origin) ?? origin
  if (SITES.size >= 4 * MAX_KEEPING_TOTAL) SITES.clear()
  SITES.set(principal, site)
  return site
}

/** Thrown, with nothing recorded, when a list holds as many principals as it may: for the principal's site, or for every site together. Its words hold counts only, never a site. `list` is the list that had no room, and `cap` whether it was the site's share or the total. */
export class KeepingFull extends Error {
  constructor (message: string, readonly list: 'kept' | 'announced' | 'read', readonly cap: 'site' | 'total') {
    super(message)
  }
}

/** Thrown when the file as a whole cannot name a partition: a Delete whose forget ends with it has not made the partition unreachable, and is owed. */
export class CodeStorageStopped extends Error {}

/** Thrown when the file holds a generation for one partition that this build cannot read: that partition cannot be named, and a Delete that reaches it says so and owes nothing, since no later start can name it either. */
export class PartitionUnnamed extends Error {}

export class CodePartitions {
  private state: State | undefined
  private unread: Unread = EMPTY_UNREAD
  /** The file could not be used as a whole, or is of another version: no partition is named from it, and nothing is written over it, until the clear. */
  private blocked = false
  private salted: string | undefined
  private readonly path: string
  private debts: ReleasesOwed | undefined
  /** The share (a digest of the top-level site) each record of a list counts in, by list and principal, when it is not the one of the principal's own site: read from the file at load and written with the record. Bounded by the lists. */
  private readonly shares: Readonly<Record<'kept' | 'announced' | 'read', Map<string, string>>> = { kept: new Map(), announced: new Map(), read: new Map() }
  /** The refusals already noted in this run, by list and cap: one note each, so a site that keeps asking cannot fill the notes. */
  private readonly refusals = new Set<string>()
  /** The digests of the sites of the principals counted lately, as `SITES` holds the sites: made with this instance's salt, and emptied with it by the clear. */
  private readonly digests = new Map<string, string>()

  /** @param salt the partition salt (`VerifierStore.partitionSalt`); the generations are keyed by a hash made with it, so the file is not a list of the sites deleted */
  private readonly log: Log

  /** Called with the stamp of each space `retire` names anew, on the direct route and on each tunnel's, for the sender of what the browser retired (`retired-spaces.ts`). */
  onRetired: ((stamp: string) => void) | undefined

  /** Called with each principal and profile `retire` names anew, once the new generation is written: the site's id in that profile ends with its partition (`site-ids.ts`). */
  onRetire: ((principal: string, profile: Profile | undefined) => void) | undefined

  constructor (private readonly dir: string, private readonly salt: () => string, private readonly sink: Log = (message) => { console.warn(message) }) {
    this.log = prefixed(sink, STORE)
    this.path = join(dir, CODE_PARTITIONS_FILE)
  }

  /**
   * How many times the principal's partition in `profile` (undefined: the shared one) has been retired: 0 until then, which is `code:<principal>` or `code:<profile>:<principal>`.
   * Throws when the file cannot be used, or holds a generation for this partition that this build cannot read: its name is not known, and 0 would be the name a Delete retired.
   */
  generationOf (principal: string, profile?: Profile): number {
    const key = this.keyOf(principal, profile)
    const { generations } = this.loaded()
    this.assertNamed(key)
    return generations.get(key) ?? 0
  }

  /** How many times any partition of the principal, the shared one and each profile's, has been retired: it rises with every Delete and every removal of a profile's storage, and never falls. */
  retirementsOf (principal: string): number {
    return EVERY_PARTITION.reduce((sum, profile) => sum + this.generationOf(principal, profile), 0)
  }

  /**
   * Records that the principal asked the node to keep something, before the ask is sent: an ask that times out can still land
   * in the node. Throws when the record cannot be written or has no room (`KeepingFull`), so a keep that Delete could not find again is never started.
   */
  noteKept (principal: string, topOrigin?: string): void {
    if (!isKeeper(principal)) return
    const { kept } = this.loaded()
    if (kept.has(principal)) return
    this.admit('kept', kept, principal, topOrigin)
    this.save()
  }

  /** Records that the principal's code is about to read Swarm content, or that a pair's space is about to be handed out, so that Delete retires its partitions and the stamps the hosts keep for them. Throws when it cannot be recorded or has no room (`KeepingFull`). */
  noteRead (principal: string, topOrigin?: string): void {
    if (!isKeeper(principal)) return
    const { read } = this.loaded()
    if (read.has(principal)) return
    this.admit('read', read, principal, topOrigin)
    this.save()
  }

  /** Records that the principal is about to ask the node to announce a root, before the ask is sent: one that times out can still land in the node. Throws when it cannot be recorded or has no room (`KeepingFull`). */
  noteAnnounced (principal: string, topOrigin?: string): void {
    if (!isKeeper(principal)) return
    const { announced } = this.loaded()
    if (announced.has(principal)) return
    this.admit('announced', announced, principal, topOrigin)
    this.save()
  }

  /** Whether the principal has asked the node to announce a root since the record was last emptied or the principal retired; true when that cannot be told, as `hasKept` is. */
  hasAnnounced (principal: string): boolean {
    return this.loaded().announced.has(principal) || this.inDoubt('announced', principal)
  }

  /**
   * Every principal that asked the node to keep something or to announce a root: the only ones that can hold a folder a Delete lets go of. Undefined when that
   * cannot be told: the file is not usable, or holds an item this build cannot read that names no principal.
   */
  keepers (): string[] | undefined {
    const { kept, announced } = this.loaded()
    if (this.blocked) return undefined
    const unread: string[] = []
    for (const container of ['kept', 'announced'] as const) {
      for (const each of this.unread.layouts[container].kept) {
        if (each.record !== undefined) continue
        if (each.name === undefined) return undefined
        unread.push(each.name)
      }
    }
    return [...new Set([...kept, ...announced, ...unread])]
  }

  /** Whether the principal has asked the node to keep something since the record was last emptied or the principal retired; true when that cannot be told: the file is not usable, or holds an item this build cannot read that names the principal or none. */
  hasKept (principal: string): boolean {
    return this.loaded().kept.has(principal) || this.inDoubt('kept', principal)
  }

  /** Whether the principal's code has read Swarm content since the record was last emptied or the principal retired; true when that cannot be told, as `hasKept` is. */
  hasRead (principal: string): boolean {
    return this.loaded().read.has(principal) || this.inDoubt('read', principal)
  }

  /**
   * The principals that run for `origin` and whose files Delete forgets: the site's own, and each integration of it that asked the node to keep something or read Swarm content, each pair of it a nested call was handed a space of, or that an item this build cannot read
   * names. A site framed by a page runs as its own origin's principal, the one its own tab uses, so a Delete of the page that framed it never lists it (its room in the lists is given back by its own Delete).
   */
  principalsOf (origin: string): string[] {
    const { kept, read } = this.loaded()
    const unread = [...this.unread.layouts.kept.kept, ...this.unread.layouts.read.kept].flatMap((each) => each.record === undefined && each.name !== undefined ? [each.name] : [])
    return [origin, ...new Set([...kept, ...read, ...unread].filter((principal) => principal !== origin && originOfKeeper(principal) === origin))]
  }

  /**
   * The principals whose forget Delete could not make while the file that names the partitions could not be used, kept in a file of its own so that they are found at
   * the next start (`createForgetsPayer`, `code-files-forget.ts`). Emptied by the clear, which deletes the node's database.
   */
  owed (): ReleasesOwed {
    this.debts ??= createOwedList(join(this.dir, CODE_FORGETS_OWED_FILE), { store: 'code-forgets-owed', what: 'The forgets owed to the IPFS node', file: CODE_FORGETS_OWED_FILE }, this.sink)
    return this.debts
  }

  /** Whether code storage is stopped for every principal: the file cannot be used, and is left as it is until the clear. */
  stopped (): boolean {
    this.loaded()
    return this.blocked
  }

  /** Whether the file may hold more of `container` for `principal` than the state shows. */
  private inDoubt (container: 'kept' | 'announced' | 'read', principal: string): boolean {
    return this.blocked || this.unread.layouts[container].kept.some((each) => each.record === undefined && (each.name === undefined || each.name === principal))
  }

  /**
   * Names the principal's partition in `profile` (undefined: the shared one) anew, so what the node cached under the old name is out of
   * reach. Retiring the shared partition also forgets that the principal kept anything, so a forget of every partition retires the shared one last. Retiring a site's own origin's principal (a Delete of the site) puts `RETIRED_SHARE` in place of the site's digest in every record that carries it: each stays, counted in its list's total and in no site's share.
   * Throws when that cannot be written.
   */
  retire (principal: string, profile?: Profile): void {
    const key = this.keyOf(principal, profile)
    const { generations, kept, announced, read } = this.loaded()
    this.assertNamed(key)
    const retiring = codePartition(principal, generations.get(key) ?? 0, profile)
    const next = Math.min((generations.get(key) ?? 0) + 1, MAX_GENERATION)
    generations.delete(key)
    generations.set(key, next)
    // The integrations that were handed the stamp of the old space (`partitionStoreKey` of its name, which names no origin) are told it is retired: the stamp of the direct route and of each tunnel's.
    for (const route of ['direct', ...TUNNEL_KINDS] as const) this.onRetired?.(partitionStoreKey(this.salt(), partitionOnRoute(route, retiring)))
    this.trimTo('generations', generations, MAX_RETIRED_PARTITIONS)
    if (profile === undefined) {
      kept.delete(principal)
      announced.delete(principal)
      read.delete(principal)
      const site = originOfKeeper(principal) === principal ? this.shareOf(principal) : undefined
      for (const container of ['kept', 'announced', 'read'] as const) {
        this.shares[container].delete(principal)
        for (const [each, tag] of this.shares[container]) if (tag === site) this.shares[container].set(each, RETIRED_SHARE)
      }
      const { layouts } = this.unread
      this.unread = { ...this.unread, layouts: { ...layouts, kept: withoutNamed(layouts.kept, (name) => name === principal), announced: withoutNamed(layouts.announced, (name) => name === principal), read: withoutNamed(layouts.read, (name) => name === principal) } }
    }
    this.save()
    // Only a retirement ends what is told per site: `clear` never does.
    this.onRetire?.(principal, profile)
  }

  /**
   * Forgets everything, in memory and on disk, what the file holds that this build cannot read included, and the members of the file it does not know: the salt the keys were
   * made with is replaced with it, the node's database is gone, and so is everything these name. It is also what ends a stop of code storage.
   */
  clear (): void {
    for (const container of ['kept', 'announced', 'read'] as const) this.shares[container].clear()
    this.digests.clear()
    this.state = emptyState()
    this.unread = EMPTY_UNREAD
    this.blocked = false
    this.salted = undefined
    this.debts = undefined
    rmSync(this.path, { force: true })
    rmSync(join(this.dir, CODE_FORGETS_OWED_FILE), { force: true })
  }

  /**
   * Adds `principal` to `items`, or throws `KeepingFull` and adds nothing: a site holds at most its share of them (`MAX_KEEPING_PER_SITE`, `MAX_READ_PER_SITE`) and every site together `MAX_KEEPING_TOTAL`. Each refusal is noted once
   * for the list and the cap it met, with counts only, so a report can say why a site's page or keep was refused.
   */
  private admit (container: 'kept' | 'announced' | 'read', items: Set<string>, principal: string, topOrigin?: string): void {
    // A record counts for the top-level site of the page whose load made it when it names that page's origin (derived as `retire` derives it, so a Delete finds the record; a text that is no origin names none), never for the frame's own origin: a page that frames thousands of content origins, each its own site, spends one share.
    const share = this.shareOf(topOrigin !== undefined && originOfKeeper(topOrigin) === topOrigin ? topOrigin : principal)
    let own = 0
    const shares = this.shares[container]
    for (const each of items) if ((shares.get(each) ?? this.shareOf(each)) === share) own += 1
    const room = SHARE_OF[container]
    const cap = own >= room ? 'site' : items.size >= MAX_KEEPING_TOTAL ? 'total' : undefined
    if (cap !== undefined) {
      const words = cap === 'site' ? `${String(own)} for the site (at most ${String(room)})` : `${String(items.size)} for every site (at most ${String(MAX_KEEPING_TOTAL)})`
      if (!this.refusals.has(`${container}:${cap}`)) {
        this.refusals.add(`${container}:${cap}`)
        noteProblem({ area: STORE, summary: `Code storage has no room to record another principal in its list of those that ${container === 'kept' ? 'kept something' : container === 'read' ? 'read Swarm content' : 'announced a root'}: it holds ${words}.`, code: `keeping-full-${cap}`, detail: container })
      }
      throw new KeepingFull(`code storage holds ${words} principals of the list of those that ${container}`, container, cap)
    }
    items.add(principal)
    if (share !== this.shareOf(principal)) shares.set(principal, share)
  }

  /** The digest of a top-level site that a record is counted by and written under (`Keeper.site`): made with the partition salt, so it is the file's own and a Clear changes every one. */
  private digestOf (site: string): string {
    this.salted ??= this.salt()
    return createHash('sha256').update(`orivon-code-share\0${this.salted}\0${site}`).digest('base64url').slice(0, 16)
  }

  /** The share a principal's record counts in when its record names none: the digest of the registrable domain of the origin it runs for. */
  private shareOf (principal: string): string {
    const known = this.digests.get(principal)
    if (known !== undefined) return known
    if (this.digests.size >= 4 * MAX_KEEPING_TOTAL) this.digests.clear()
    const share = this.digestOf(siteOfKeeper(principal))
    this.digests.set(principal, share)
    return share
  }

  /** Drops the oldest of `items` past `max`, and with each the items of the file that name it, so that none comes back as a live one at the next start. */
  private trimTo (container: Container, items: Set<string> | Map<string, number>, max: number): void {
    const gone = new Set<string>()
    for (const oldest of [...items.keys()]) {
      if (items.size <= max) break
      items.delete(oldest)
      gone.add(oldest)
    }
    if (gone.size === 0) return
    const { layouts } = this.unread
    this.unread = { ...this.unread, layouts: { ...layouts, [container]: withoutNamed(layouts[container], (name) => gone.has(name)) } }
  }

  /** Throws when no partition can be named from the file: it cannot be used, or it holds a generation for `key` that this build cannot read. */
  private assertNamed (key: string): void {
    if (this.blocked) throw new CodeStorageStopped('code storage is stopped: the file that names the partitions of code cannot be used')
    // Only a generation this build cannot read leaves a partition unnamed; a readable one past the room is dropped here as it is when a Delete writes one.
    if (!keepsUnreadable(this.unread.layouts.generations, key)) return
    noteProblem({ area: STORE, summary: 'Code storage is stopped for a site or an integration: the file holds a generation for its partition that this build cannot read.', code: 'generation-unread', detail: CODE_PARTITIONS_FILE })
    throw new PartitionUnnamed('code storage is stopped for this principal: the file holds a generation for its partition that this build cannot read')
  }

  /** Stops code storage until the clear, and tells a report, a read error first as something a restart may mend and then, like the rest, as something clearing the cached data (which deletes the node's database) ends. */
  private stop (cause: Unusable | 'other-version'): void {
    this.blocked = true
    const clear = 'Clearing the cached data starts it again.'
    const summary = cause === 'unread' ? `Code storage is stopped: the file that names the partitions of code could not be read. Restarting Orivon may mend that; if it does not, clearing the cached data starts it again.`
      : cause === 'too-large' ? `Code storage is stopped: the file that names the partitions of code is too large to read. ${clear}`
        : cause === 'other-version' ? `Code storage is stopped: the file that names the partitions of code is of a version this build does not read. ${clear}`
          : `Code storage is stopped: the file that names the partitions of code cannot be used. ${clear}`
    noteProblem({ area: STORE, summary, code: cause === 'form' || cause === 'not-json' ? 'unusable' : cause, detail: CODE_PARTITIONS_FILE })
  }

  private keyOf (principal: string, profile?: Profile): string {
    this.salted ??= this.salt()
    return createHash('sha256').update(`orivon-code-partition\0${this.salted}\0${profile ?? ''}\0${principal}`).digest('hex')
  }

  private loaded (): State {
    this.state ??= this.fromDisk()
    return this.state
  }

  /** Reads the file. A file that is missing starts the state empty. One that cannot be used (it is copied beside itself first), or is of another version, stops code storage; a file with no version is of version 1. */
  private fromDisk (): State {
    const read = readStoredFile(this.path, undefined, this.log, { ownNote: true })
    if (read.kind !== 'read') {
      if (read.kind === 'unreadable') this.stop(read.cause)
      return emptyState()
    }
    const wrong = CONTAINERS.find((name) => read.file[name] !== undefined && !(name === 'generations' ? isRecord(read.file[name]) : Array.isArray(read.file[name])))
    const versioned = read.file['version'] === undefined || read.file['version'] === FILE_VERSION
    if (wrong !== undefined || !versioned) {
      setAside(this.path, wrong === undefined ? 'is not a file of a version this build reads' : `holds no ${wrong === 'generations' ? 'object' : 'list'} of ${wrong}`, this.log, 'form', true)
      this.stop(wrong === undefined ? 'other-version' : 'form')
      return emptyState()
    }
    const listed = (name: keyof typeof SHAPES) => scanKept(SHAPES[name], withoutRepeats(SHAPES[name], writtenList(read.file[name] as unknown[] | undefined ?? [], read.text, name)), '')
    const generations = scanKept(generationShape, writtenMembers(read.text, 'generations') ?? [], '')
    const kept = listed('kept')
    const announcing = listed('announced')
    const reading = listed('read')
    this.unread = { layouts: { generations: generations.layout, kept: kept.layout, announced: announcing.layout, read: reading.layout }, top: unknownMembers(undefined, read.text, FILE_KEYS) }
    const counts = addCounts(...[generations, kept, announcing, reading].map((each) => countKept(each.layout)))
    if (counts.unread + counts.over > 0) this.log(`${String(counts.unread + counts.over)} records cannot be read by this build, or are past the room it has, and are kept as the file has them`)
    noteStore(WORDS, undefined, counts, CODE_PARTITIONS_FILE)
    for (const [name, listing] of [['kept', kept], ['announced', announcing], ['read', reading]] as const) {
      this.shares[name].clear()
      for (const { principal, site } of listing.records) if (site !== undefined) this.shares[name].set(principal, site)
    }
    return { generations: new Map(generations.records), kept: new Set(kept.records.map((each) => each.principal)), announced: new Set(announcing.records.map((each) => each.principal)), read: new Set(reading.records.map((each) => each.principal)) }
  }

  private save (): void {
    const { generations, kept, announced, read } = this.loaded()
    if (this.blocked) throw new CodeStorageStopped('code storage is stopped: code-partitions.json cannot be used and is not written over')
    mkdirSync(this.dir, { recursive: true })
    const { layouts } = this.unread
    const keepers = (name: 'kept' | 'announced' | 'read', principals: ReadonlySet<string>): Keeper[] => [...principals].map((principal) => {
      const site = this.shares[name].get(principal)
      return site === undefined ? { principal } : { principal, site }
    })
    const composed = {
      generations: composeReplacing(generationShape, [...generations], layouts.generations),
      kept: composeReplacing(SHAPES.kept, keepers('kept', kept), layouts.kept),
      announced: composeReplacing(SHAPES.announced, keepers('announced', announced), layouts.announced),
      read: composeReplacing(SHAPES.read, keepers('read', read), layouts.read)
    }
    const members = [`"version":${String(FILE_VERSION)}`, `"generations":{${composed.generations.parts.join(',')}}`, ...(['kept', 'announced', 'read'] as const).map((name) => `"${name}":[${composed[name].parts.join(',')}]`)]
    writeFileAtomic(this.path, fileText(members, this.unread.top))
    this.unread = { ...this.unread, layouts: { generations: composed.generations.layout, kept: composed.kept.layout, announced: composed.announced.layout, read: composed.read.layout } }
  }
}
