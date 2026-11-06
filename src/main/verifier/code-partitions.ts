// What main remembers about the partitions it names for a principal's code (`codePartition`, below): a generation
// per principal and profile, which Delete raises so that what the IPFS node cached under the old name can no longer be asked for, the
// principals that asked the node to keep something, the only ones whose pins Delete has to let go of, and the keys of the Swarm chunk rows
// the verifier host still has to delete for a partition that was given up. All are cleared with the partition salt, because clearing
// cached data deletes the node's database and replaces the host's chunk file. What the file holds that this build does not hold (a record it
// cannot read, one past its room, a key of the file it does not know) is kept as the file has it through every save, until the clear. A
// generation this build cannot read for a principal's key leaves that partition unnamed: naming it from 0 would reuse the name a Delete retired, so
// code storage for that principal fails, and a Delete never writes a lower generation over it. A file that cannot be used as a whole, or is of another
// version, stops code storage for every principal until the clear, for the same reason.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { isRecord, readStoredFile, setAside } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'
import { NO_KEPT, keepsName, scanKept, writtenList, writtenMembers } from '../integrations/kept-list.js'
import type { KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { composeReplacing, fileText, noteStore, prefixed, withoutNamed, withoutRepeats } from '../integrations/kept-stores.js'
import { unknownMembers } from '../integrations/unread-rows.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { HostReplies } from '../../protocols/verifier-host/protocol.js'
import { swarmChunkFile } from '../../protocols/verifier-host/swarm-chunk-files.js'
import { chunkStoreKeys } from '../../protocols/verifier-host/swarm-chunk-sites.js'
import { PROFILES } from '../route/site-partition.js'
import type { Profile } from '../route/site-partition.js'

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
const CONTAINERS = ['generations', 'kept', 'read', 'chunks'] as const
type Container = typeof CONTAINERS[number]
const FILE_VERSION = 1
const FILE_KEYS: ReadonlySet<string> = new Set(['version', ...CONTAINERS])
const STORE = 'code-partitions'
const CODE_PARTITIONS_FILE = 'code-partitions.json'
const WORDS = { area: STORE, what: 'The code partitions' } as const

interface State {
  readonly generations: Map<string, number>
  readonly kept: Set<string>
  /** Principals whose code read Swarm content: its chunks sit under their partitions, and Delete queues those too. */
  readonly read: Set<string>
  readonly chunks: Set<string>
}

/** What the file holds that the state does not: where it stands in each list or object, and the members of the file this build does not know. */
interface Unread {
  readonly layouts: Readonly<Record<Container, KeptLayout>>
  readonly top: string
}

const EMPTY_UNREAD: Unread = { layouts: { generations: NO_KEPT, kept: NO_KEPT, read: NO_KEPT, chunks: NO_KEPT }, top: '' }
const emptyState = (): State => ({ generations: new Map(), kept: new Set(), read: new Set(), chunks: new Set() })

/** A principal's generation: a member of `generations` whose key is a hash this build makes and whose value is a number it counts to. */
type Generation = readonly [key: string, generation: number]

const generationShape: KeptShape<Generation> = {
  read: (value) => Array.isArray(value) && typeof value[0] === 'string' && KEY.test(value[0]) && typeof value[1] === 'number' && Number.isSafeInteger(value[1]) && value[1] >= 1 && value[1] <= MAX_GENERATION ? [value[0], value[1]] : undefined,
  keyOf: ([key]) => key,
  nameOf: (value) => Array.isArray(value) && typeof value[0] === 'string' ? value[0] : undefined,
  write: ([key, generation]) => `${JSON.stringify(key)}:${String(generation)}`,
  limit: { max: MAX_RETIRED_PARTITIONS, keep: 'last' }
}

/** A list of texts this build holds as a set: the entries that are not such a text are kept as written. */
const textsShape = (fits: (value: string) => boolean, max: number): KeptShape<string> => ({
  read: (value) => typeof value === 'string' && fits(value) ? value : undefined,
  keyOf: (text) => text,
  nameOf: (value) => typeof value === 'string' ? value : undefined,
  write: (text) => JSON.stringify(text),
  limit: { max, keep: 'last' }
})

const SHAPES = {
  kept: textsShape(isKeeper, MAX_KEEPING_PRINCIPALS),
  read: textsShape(isKeeper, MAX_KEEPING_PRINCIPALS),
  chunks: textsShape((key) => CHUNK_KEY.test(key), MAX_CHUNKS_TO_FORGET)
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
function isKeeper (principal: string): boolean {
  if (principal.length > MAX_PRINCIPAL) return false
  const parsed = parsePrincipal(principal)
  return parsed !== null && parsed.kind !== 'internal'
}

/** The origin a principal runs for, or undefined for one that is neither a site nor an integration (an extension runs for no site). */
function originOfKeeper (principal: string): string | undefined {
  const parsed = parsePrincipal(principal)
  return parsed === null || parsed.kind === 'internal' || parsed.kind === 'extension' ? undefined : parsed.origin
}

export class CodePartitions {
  private state: State | undefined
  private unread: Unread = EMPTY_UNREAD
  /** The file could not be used as a whole, or is of another version: no partition is named from it, and nothing is written over it, until the clear. */
  private blocked = false
  private salted: string | undefined
  private readonly path: string

  /** @param salt the partition salt (`VerifierStore.partitionSalt`); the generations are keyed by a hash made with it, so the file is not a list of the sites deleted */
  private readonly log: Log

  constructor (private readonly dir: string, private readonly salt: () => string, log: Log = (message) => { console.warn(message) }) {
    this.log = prefixed(log, STORE)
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
    const { generations, kept, read } = this.loaded()
    this.assertNamed(key)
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
      read.delete(principal)
      const { layouts } = this.unread
      this.unread = { ...this.unread, layouts: { ...layouts, kept: withoutNamed(layouts.kept, (name) => name === principal), read: withoutNamed(layouts.read, (name) => name === principal) } }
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
    const gone = new Set(keys)
    const { layouts } = this.unread
    this.unread = { ...this.unread, layouts: { ...layouts, chunks: withoutNamed(layouts.chunks, (name) => gone.has(name)) } }
    this.save()
  }

  /**
   * Forgets everything, in memory and on disk, what the file holds that this build cannot read included, and the members of the file it does not know: the salt the keys were
   * made with is replaced with it, the node's database is gone, and so is everything these name. It is also what ends a stop of code storage.
   */
  clear (): void {
    this.state = emptyState()
    this.unread = EMPTY_UNREAD
    this.blocked = false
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

  /** Throws when no partition can be named from the file: it cannot be used, or it holds a generation for `key` that this build cannot read. */
  private assertNamed (key: string): void {
    if (this.blocked) throw new Error('code storage is stopped: the file that names the partitions of code cannot be used')
    if (!keepsName(this.unread.layouts.generations, key)) return
    noteProblem({ area: STORE, summary: 'Code storage is stopped for a site or an integration: the file holds a generation for its partition that this build cannot read.', code: 'generation-unread', detail: CODE_PARTITIONS_FILE })
    throw new Error('code storage is stopped for this principal: the file holds a generation for its partition that this build cannot read')
  }

  /** Stops code storage until the clear, and tells a report. */
  private stop (why: string): void {
    this.blocked = true
    noteProblem({ area: STORE, summary: 'Code storage is stopped: the file that names the partitions of code cannot be used. Clearing the cached data starts it again.', code: why, detail: CODE_PARTITIONS_FILE })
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
    const read = readStoredFile(this.path, undefined, this.log)
    if (read.kind !== 'read') {
      if (read.kind === 'unreadable') this.stop('unusable')
      return emptyState()
    }
    const wrong = CONTAINERS.find((name) => read.file[name] !== undefined && !(name === 'generations' ? isRecord(read.file[name]) : Array.isArray(read.file[name])))
    const versioned = read.file['version'] === undefined || read.file['version'] === FILE_VERSION
    if (wrong !== undefined || !versioned) {
      setAside(this.path, wrong === undefined ? 'is not a file of a version this build reads' : `holds no ${wrong === 'generations' ? 'object' : 'list'} of ${wrong}`, this.log)
      this.stop(wrong === undefined ? 'other-version' : 'unusable')
      return emptyState()
    }
    const listed = (name: keyof typeof SHAPES) => scanKept(SHAPES[name], withoutRepeats(SHAPES[name], writtenList(read.file[name] as unknown[] | undefined ?? [], read.text, name)), '')
    const generations = scanKept(generationShape, writtenMembers(read.text, 'generations') ?? [], '')
    const kept = listed('kept')
    const reading = listed('read')
    const chunks = listed('chunks')
    this.unread = { layouts: { generations: generations.layout, kept: kept.layout, read: reading.layout, chunks: chunks.layout }, top: unknownMembers(undefined, read.text, FILE_KEYS) }
    const count = [generations, kept, reading, chunks].reduce((sum, each) => sum + each.layout.kept.length, 0)
    if (count > 0) this.log(`${String(count)} records cannot be read by this build, or are past the room it has, and are kept as the file has them`)
    noteStore(WORDS, undefined, count, CODE_PARTITIONS_FILE)
    return { generations: new Map(generations.records), kept: new Set(kept.records), read: new Set(reading.records), chunks: new Set(chunks.records) }
  }

  private save (): void {
    const { generations, kept, read, chunks } = this.loaded()
    if (this.blocked) throw new Error('code storage is stopped: code-partitions.json cannot be used and is not written over')
    mkdirSync(this.dir, { recursive: true })
    const { layouts } = this.unread
    const composed = {
      generations: composeReplacing(generationShape, [...generations], layouts.generations),
      kept: composeReplacing(SHAPES.kept, [...kept], layouts.kept),
      read: composeReplacing(SHAPES.read, [...read], layouts.read),
      chunks: composeReplacing(SHAPES.chunks, [...chunks], layouts.chunks)
    }
    const members = [`"version":${String(FILE_VERSION)}`, `"generations":{${composed.generations.parts.join(',')}}`, ...(['kept', 'read', 'chunks'] as const).map((name) => `"${name}":[${composed[name].parts.join(',')}]`)]
    writeFileAtomic(this.path, fileText(members, this.unread.top))
    this.unread = { ...this.unread, layouts: { generations: composed.generations.layout, kept: composed.kept.layout, read: composed.read.layout, chunks: composed.chunks.layout } }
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
}

/** Every partition a principal can keep in: undefined for the shared one, then each profile the browser knows. Whatever profile the site runs in now, it may have kept in another before. */
const EVERY_PARTITION: readonly (Profile | undefined)[] = [undefined, ...PROFILES]

export interface CodeFilesForgetDeps extends CodeFilesDeps {
  /** The partitions to forget in, every one the browser names when left out. */
  readonly profiles?: readonly (Profile | undefined)[]
}

/** Why some pins may remain in a partition, and whether the node answered that it is unavailable, which ends a walk of the partitions. */
interface Remains { readonly reason: string, readonly unavailable: boolean }

/** Lets go of every pin of the principal in the partition of `profile`, listing again until the node lists none; undefined when it holds none, else why some may remain. */
async function letGoOfPins (principal: string, profile: Profile | undefined, deps: CodeFilesDeps): Promise<Remains | undefined> {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const listed = await deps.pins(principal, profile, CALL_DEADLINE_MS)
    // The host refuses only a partition name it would never keep in (a principal near the longest it admits, at a high generation): nothing is held there.
    if (!listed.ok) return listed.failure === 'refused' ? undefined : { reason: listed.reason, unavailable: listed.failure === 'unavailable' }
    if (listed.pins.length === 0) return undefined
    let letGo = 0
    for (const { cid } of listed.pins) {
      const reply = await deps.unpin(principal, profile, cid, CALL_DEADLINE_MS)
      if (reply.ok) letGo++
      else if (reply.failure !== 'not-found') return { reason: reply.reason, unavailable: reply.failure === 'unavailable' }
    }
    // A list that names pins the node says it does not hold cannot be emptied by asking again.
    if (letGo === 0) return undefined
  }
  return { reason: 'the node still listed pins after every round', unavailable: false }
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
            left = await letGoOfPins(principal, profile, deps)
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
      // The shared partition last: it is the one that forgets the principal kept anything. A partition that cannot be named anew (its generation is one this build cannot read) does not stop the others from being.
      const unnamed: unknown[] = []
      for (const profile of [...profiles].sort((a, b) => Number(a === undefined) - Number(b === undefined))) {
        try {
          partitions.retire(principal, profile)
        } catch (error) {
          unnamed.push(error)
        }
      }
      // The page of a site mounts in the partition named by its origin, which a retirement does not rename.
      if (parsePrincipal(principal)?.kind === 'site') partitions.forgetChunksOf(principal)
      if (unnamed.length > 0) throw unnamed[0]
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
      if (kept) remains = await letGoOfPins(principal, profile, deps)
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
