// What main remembers about the partitions it names for a principal's code (`codePartition`, below): a generation
// per principal and profile, which Delete raises so that what the IPFS node cached under the old name can no longer be asked for, the
// principals that asked the node to keep something, the only ones whose pins Delete has to let go of, the ones that asked it to announce a root,
// the only ones whose announces Delete withdraws, and the keys of the Swarm chunk rows the verifier host still has to delete for a partition that was
// given up. All are cleared with the partition salt, because clearing cached data deletes the node's database and replaces the host's chunk file.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { HostReplies } from '../../protocols/verifier-host/protocol.js'
import { swarmChunkFile } from '../../protocols/verifier-host/swarm-chunk-files.js'
import { chunkStoreKeys } from '../../protocols/verifier-host/swarm-chunk-sites.js'
import { PROFILES } from '../route/site-partition.js'
import type { Profile } from '../route/site-partition.js'
import type { HeldByOthers, OthersHolding } from './copy-holders.js'

/** Generations kept at once, the oldest raised dropped first: what a dropped one gives back is blocks the node cached, never a pin, which Delete lets go of first. */
export const MAX_RETIRED_PARTITIONS = 4096
/** Principals recorded as having asked the node to keep something. Each needed a store grant from the person; the oldest is dropped past this. */
export const MAX_KEEPING_PRINCIPALS = 4096
/** The longest principal the host admits after `code:` (200 characters). One longer than 200 - 1 - digits(generation) is refused once Delete has named its partition anew, which refuses a keep and never mixes two names up. */
const MAX_PRINCIPAL = 200
/** Keys of Swarm chunk rows waiting for the host to delete them, the oldest dropped first past this: what is dropped is aged out by the chunk store's own cap. */
export const MAX_CHUNKS_TO_FORGET = 8192
const KEY = /^[0-9a-f]{64}$/
/** A partition key as `partitionStoreKey` makes it. */
const CHUNK_KEY = /^[A-Za-z0-9_-]{43}$/
const MAX_GENERATION = 1_000_000_000

interface State {
  readonly generations: Map<string, number>
  readonly kept: Set<string>
  /** Principals that asked the node to announce a root: the only ones whose announces a Delete withdraws. */
  readonly announced: Set<string>
  /** Principals whose code read Swarm content: its chunks sit under their partitions, and Delete queues those too. */
  readonly read: Set<string>
  readonly chunks: Set<string>
}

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

export class CodePartitions {
  private state: State | undefined
  private salted: string | undefined
  private readonly path: string

  /** @param salt the partition salt (`VerifierStore.partitionSalt`); the generations are keyed by a hash made with it, so the file is not a list of the sites deleted */
  constructor (private readonly dir: string, private readonly salt: () => string) {
    this.path = join(dir, 'code-partitions.json')
  }

  /** How many times the principal's partition in `profile` (undefined: the shared one) has been retired: 0 until then, which is `code:<principal>` or `code:<profile>:<principal>`. */
  generationOf (principal: string, profile?: Profile): number {
    const key = this.keyOf(principal, profile)
    return this.loaded().generations.get(key) ?? 0
  }

  /** How many times any partition of the principal, the shared one and each profile's, has been retired: it rises with every Delete and every removal of a profile's storage, and never falls. */
  retirementsOf (principal: string): number {
    return EVERY_PARTITION.reduce((sum, profile) => sum + this.generationOf(principal, profile), 0)
  }

  /**
   * Records that the principal asked the node to keep something, before the ask is sent: an ask that times out can still land
   * in the node. Throws when the record cannot be written, so a keep that Delete could not find again is never started.
   */
  noteKept (principal: string): void {
    if (!isKeeper(principal)) return
    const { kept } = this.loaded()
    if (kept.has(principal)) return
    kept.add(principal)
    for (const oldest of kept) {
      if (kept.size <= MAX_KEEPING_PRINCIPALS) break
      kept.delete(oldest)
    }
    this.save()
  }

  /** Records that the principal's code is about to read Swarm content, so that Delete finds the chunks the host keeps for its partitions. Throws when it cannot be recorded. */
  noteRead (principal: string): void {
    if (!isKeeper(principal)) return
    const { read } = this.loaded()
    if (read.has(principal)) return
    read.add(principal)
    for (const oldest of read) {
      if (read.size <= MAX_KEEPING_PRINCIPALS) break
      read.delete(oldest)
    }
    this.save()
  }

  /** Records that the principal is about to ask the node to announce a root, before the ask is sent: one that times out can still land in the node. Throws when it cannot be recorded. */
  noteAnnounced (principal: string): void {
    if (!isKeeper(principal)) return
    const { announced } = this.loaded()
    if (announced.has(principal)) return
    announced.add(principal)
    for (const oldest of announced) {
      if (announced.size <= MAX_KEEPING_PRINCIPALS) break
      announced.delete(oldest)
    }
    this.save()
  }

  /** Whether the principal has asked the node to announce a root since the record was last emptied or the principal retired. */
  hasAnnounced (principal: string): boolean {
    return this.loaded().announced.has(principal)
  }

  /** Every principal that asked the node to keep something or to announce a root: the only ones that can hold a folder a Delete lets go of. */
  keepers (): string[] {
    const { kept, announced } = this.loaded()
    return [...new Set([...kept, ...announced])]
  }

  /** Whether the principal has asked the node to keep something since the record was last emptied or the principal retired. */
  hasKept (principal: string): boolean {
    return this.loaded().kept.has(principal)
  }

  /** Whether the principal's code has read Swarm content since the record was last emptied or the principal retired. */
  hasRead (principal: string): boolean {
    return this.loaded().read.has(principal)
  }

  /** The principals that run for `origin` and whose files Delete forgets: the site's own, and each integration of it that asked the node to keep something or read Swarm content. */
  principalsOf (origin: string): string[] {
    const { kept, read } = this.loaded()
    return [origin, ...new Set([...kept, ...read].filter((principal) => principal !== origin && originOfKeeper(principal) === origin))]
  }

  /**
   * Names the principal's partition in `profile` (undefined: the shared one) anew, so what the node cached under the old name is out of
   * reach, and queues the Swarm chunk rows the host kept under the old name for deletion. Retiring the shared partition also forgets that
   * the principal kept anything, so a forget of every partition retires the shared one last. Throws when that cannot be written.
   */
  retire (principal: string, profile?: Profile): void {
    const key = this.keyOf(principal, profile)
    const { generations, kept, announced, read } = this.loaded()
    this.queueChunks(codePartition(principal, generations.get(key) ?? 0, profile))
    const next = Math.min((generations.get(key) ?? 0) + 1, MAX_GENERATION)
    generations.delete(key)
    generations.set(key, next)
    for (const oldest of generations.keys()) {
      if (generations.size <= MAX_RETIRED_PARTITIONS) break
      generations.delete(oldest)
    }
    if (profile === undefined) {
      kept.delete(principal)
      announced.delete(principal)
      read.delete(principal)
    }
    this.save()
  }

  /** Queues the Swarm chunk rows the host kept under `partition` (on every route) for deletion. Throws when that cannot be written. */
  forgetChunksOf (partition: string): void {
    this.queueChunks(partition)
    this.save()
  }

  /** The keys of the chunk rows queued for deletion, oldest first, for the host to delete. */
  chunksToForget (): string[] {
    return [...this.loaded().chunks]
  }

  /** Drops `keys` from the queue once the host has deleted their rows. */
  chunksForgotten (keys: readonly string[]): void {
    const { chunks } = this.loaded()
    for (const key of keys) chunks.delete(key)
    this.save()
  }

  /** Forgets everything, in memory and on disk: the node's database is gone, and so is everything these name. */
  clear (): void {
    this.state = { generations: new Map(), kept: new Set(), announced: new Set(), read: new Set(), chunks: new Set() }
    this.salted = undefined
    rmSync(this.path, { force: true })
  }

  /** Adds the keys of `partition`'s chunk rows to the queue, unless the host has no chunk file in this profile, which then has no rows to delete. Not saved. */
  private queueChunks (partition: string): void {
    this.salted ??= this.salt()
    if (!existsSync(join(this.dir, swarmChunkFile(this.salted)))) return
    const { chunks } = this.loaded()
    for (const key of chunkStoreKeys(this.salted, partition)) {
      chunks.delete(key)
      chunks.add(key)
    }
    for (const oldest of chunks) {
      if (chunks.size <= MAX_CHUNKS_TO_FORGET) break
      chunks.delete(oldest)
    }
  }

  private keyOf (principal: string, profile?: Profile): string {
    this.salted ??= this.salt()
    return createHash('sha256').update(`orivon-code-partition\0${this.salted}\0${profile ?? ''}\0${principal}`).digest('hex')
  }

  private loaded (): State {
    this.state ??= this.fromDisk()
    return this.state
  }

  private fromDisk (): State {
    let stored: unknown
    try {
      stored = JSON.parse(readFileSync(this.path, 'utf8'))
    } catch {
      return { generations: new Map(), kept: new Set(), announced: new Set(), read: new Set(), chunks: new Set() }
    }
    const { generations, kept, announced, read, chunks } = (typeof stored === 'object' && stored !== null ? stored : {}) as { generations?: unknown, kept?: unknown, announced?: unknown, read?: unknown, chunks?: unknown }
    const numbered = typeof generations === 'object' && generations !== null ? Object.entries(generations) : []
    const named = Array.isArray(kept) ? kept : []
    const announcing = Array.isArray(announced) ? announced : []
    const reading = Array.isArray(read) ? read : []
    const queued = Array.isArray(chunks) ? chunks : []
    return {
      chunks: new Set(queued.filter((key): key is string => typeof key === 'string' && CHUNK_KEY.test(key)).slice(-MAX_CHUNKS_TO_FORGET)),
      generations: new Map(numbered.filter((entry): entry is [string, number] => KEY.test(entry[0]) && Number.isSafeInteger(entry[1]) && entry[1] >= 1 && entry[1] <= MAX_GENERATION).slice(-MAX_RETIRED_PARTITIONS)),
      kept: new Set(named.filter((principal): principal is string => typeof principal === 'string' && isKeeper(principal)).slice(-MAX_KEEPING_PRINCIPALS)),
      announced: new Set(announcing.filter((principal): principal is string => typeof principal === 'string' && isKeeper(principal)).slice(-MAX_KEEPING_PRINCIPALS)),
      read: new Set(reading.filter((principal): principal is string => typeof principal === 'string' && isKeeper(principal)).slice(-MAX_KEEPING_PRINCIPALS))
    }
  }

  private save (): void {
    const { generations, kept, announced, read, chunks } = this.loaded()
    mkdirSync(this.dir, { recursive: true })
    writeFileAtomic(this.path, JSON.stringify({ generations: Object.fromEntries(generations), kept: [...kept], announced: [...announced], read: [...read], chunks: [...chunks] }))
  }
}

/** The most a round of the node's list is waited for, and each let-go of a pin. Both stay on this computer. */
const CALL_DEADLINE_MS = 30_000
/** One list holds at most 1000 pins, so this many rounds let go of far more than a store can hold. */
const MAX_ROUNDS = 20

export interface CodeFilesDeps {
  readonly partitions: () => CodePartitions
  /** Both calls name the principal's partition in `profile` (undefined: the shared one) at the generation it holds now; the pins kept in one profile are listed under that profile's name and no other. */
  readonly pins: (principal: string, profile: Profile | undefined, deadlineMs: number) => Promise<HostReplies['ipfs-pins']>
  readonly unpin: (principal: string, profile: Profile | undefined, cid: string, deadlineMs: number) => Promise<HostReplies['ipfs-pin']>
  /** Has the verifier host delete the Swarm chunk rows a retirement queued: now when it listens, at its next start otherwise. Never rejects, since the queue keeps what could not be sent. */
  readonly deliverChunks?: () => Promise<void>
  /**
   * Asks the person's pinning service to let go of the folders just listed, except those `others` says another caller still keeps or announces: undefined when it has,
   * or when there is none; else why it may still hold a copy. Never rejects.
   */
  readonly release?: (cids: readonly string[], others: HeldByOthers) => Promise<string | undefined>
  /** Which folders a caller other than the one letting go still keeps or announces; without it nothing can be told, and no copy at the service is let go of. */
  readonly othersHolding?: OthersHolding
  /** Stops the node announcing what the principal announces in the partition of `profile`, before its pins are let go of: undefined when nothing needed withdrawing or all was, else why something may remain. */
  readonly withdraw?: (principal: string, profile: Profile | undefined) => Promise<Remains | undefined>
}

/** Every partition a principal can keep in: undefined for the shared one, then each profile the browser knows. Whatever profile the site runs in now, it may have kept in another before. */
export const EVERY_PARTITION: readonly (Profile | undefined)[] = [undefined, ...PROFILES]

export interface CodeFilesForgetDeps extends CodeFilesDeps {
  /** The partitions to forget in, every one the browser names when left out. */
  readonly profiles?: readonly (Profile | undefined)[]
}

/** Why some pins or announces may remain in a partition, and whether the node answered that it is unavailable, which ends a walk of the partitions. */
export interface Remains { readonly reason: string, readonly unavailable: boolean }

/**
 * Withdraws what the principal announces in the partition of `profile`, then lets go of every pin of the principal there: an announce left under a pin
 * that is gone would be dropped by the node's own sweep, but a Delete that can ask makes the site stop being announced at once. Undefined when nothing
 * remains, else why something may. A node that cannot be asked ends the walk without trying the pins, which it could not answer either.
 */
async function letGoOfPins (principal: string, profile: Profile | undefined, leaving: readonly (Profile | undefined)[], deps: CodeFilesDeps): Promise<Remains | undefined> {
  const withdrawn = await deps.withdraw?.(principal, profile)
  if (withdrawn?.unavailable === true) return withdrawn
  return await letGoOfListedPins(principal, profile, leaving, deps) ?? withdrawn
}

/**
 * Lets go of every pin of the principal in the partition of `profile`, listing again until the node lists none, and of the copy the pinning service holds of each
 * folder listed that no other caller keeps or announces (`leaving` are the principal's partitions going together: they are not other callers); undefined when
 * nothing may remain, else why some may.
 */
async function letGoOfListedPins (principal: string, profile: Profile | undefined, leaving: readonly (Profile | undefined)[], deps: CodeFilesDeps): Promise<Remains | undefined> {
  let service: string | undefined
  const remaining = (node: Remains | undefined): Remains | undefined => service === undefined ? node : { reason: node === undefined ? service : `${node.reason}; ${service}`, unavailable: node?.unavailable ?? false }
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const listed = await deps.pins(principal, profile, CALL_DEADLINE_MS)
    // The host refuses only a partition name it would never keep in (a principal near the longest it admits, at a high generation): nothing is held there.
    if (!listed.ok) return remaining(listed.failure === 'refused' ? undefined : { reason: listed.reason, unavailable: listed.failure === 'unavailable' })
    if (listed.pins.length === 0) return remaining(undefined)
    service ??= await deps.release?.(listed.pins.map((pin) => pin.cid), async (cids) => await deps.othersHolding?.({ principal, partitions: leaving }, cids))
    let letGo = 0
    for (const { cid } of listed.pins) {
      const reply = await deps.unpin(principal, profile, cid, CALL_DEADLINE_MS)
      if (reply.ok) letGo++
      else if (reply.failure !== 'not-found') return remaining({ reason: reply.reason, unavailable: reply.failure === 'unavailable' })
    }
    // A list that names pins the node says it does not hold cannot be emptied by asking again.
    if (letGo === 0) return remaining(undefined)
  }
  return remaining({ reason: 'the node still listed pins after every round', unavailable: false })
}

/**
 * The forget of one principal's files in the node, for Delete and for the removal of one integration: it lets go of the pins
 * the principal's code made in every partition it can keep in (only when it asked the node to keep something: the node is not
 * started for any other), then names every one of those partitions anew whatever happened, so blocks left behind as cache can
 * no longer be read in any profile. Unpinning comes first: a pin left under the old name can never be listed again. A partition
 * the node cannot be asked about, or let go in, because the node is down ends the walk, since the node is the same for all
 * of them; any other failure is kept and the walk goes on to the next partition. Throws, with the first reason, when the node
 * could not be asked or did not let go of a pin. The Swarm chunks the verifier host kept go with the partitions: those of every
 * partition retired, and the page's own for a site (`deliverChunks`).
 */
export function createCodeFilesForgetter (deps: CodeFilesForgetDeps): (principal: string) => Promise<void> {
  const profiles = deps.profiles ?? EVERY_PARTITION
  return async (principal) => {
    const partitions = deps.partitions()
    let remains: string | undefined
    try {
      if (partitions.hasKept(principal)) {
        for (const profile of profiles) {
          let left: Remains | undefined
          try {
            left = await letGoOfPins(principal, profile, profiles, deps)
          } catch (error) {
            remains ??= error instanceof Error ? error.message : String(error)
            break
          }
          if (left === undefined) continue
          remains ??= left.reason
          if (left.unavailable) break
        }
      }
    } finally {
      // The shared partition last: it is the one that forgets the principal kept anything.
      for (const profile of [...profiles].sort((a, b) => Number(a === undefined) - Number(b === undefined))) partitions.retire(principal, profile)
      // The page of a site mounts in the partition named by its origin, which a retirement does not rename.
      if (parsePrincipal(principal)?.kind === 'site') partitions.forgetChunksOf(principal)
    }
    await deps.deliverChunks?.()
    if (remains !== undefined) throw new Error(`the IPFS node may still hold files this site kept: ${remains}`)
  }
}

/**
 * The forget of what one principal kept inside one profile, for the removal of a website's separate storage there: it lets go of
 * the pins in that profile's partition, then names that partition anew, whatever happened, and no other: the pins it kept in the
 * other profiles and outside any stay listed under their own names. The principal stays recorded as having kept something, so a
 * Delete that follows still finds what could not be let go of in the others. Throws when the node could not be asked or did not
 * let go of a pin.
 */
export function createProfileFilesForgetter (deps: CodeFilesDeps): (principal: string, profile: Profile) => Promise<void> {
  return async (principal, profile) => {
    const partitions = deps.partitions()
    const kept = partitions.hasKept(principal)
    if (!kept && !partitions.hasRead(principal)) return
    let remains: Remains | undefined
    try {
      if (kept) remains = await letGoOfPins(principal, profile, [profile], deps)
    } finally {
      partitions.retire(principal, profile)
    }
    await deps.deliverChunks?.()
    if (remains !== undefined) throw new Error(`the IPFS node may still hold files this site kept in its separate storage: ${remains.reason}`)
  }
}

/** The forget of one profile for the site at `origin`: `createProfileFilesForgetter` for the site's own principal and each integration of it that kept something. Every principal is tried; the first failure is thrown. */
export function createOriginProfileForgetter (deps: CodeFilesDeps): (origin: string, profile: Profile) => Promise<void> {
  const forgetPrincipal = createProfileFilesForgetter(deps)
  return async (origin, profile) => {
    const failures: unknown[] = []
    for (const principal of deps.partitions().principalsOf(origin)) {
      try {
        await forgetPrincipal(principal, profile)
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) throw failures[0]
  }
}
