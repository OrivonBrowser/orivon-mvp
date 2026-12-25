// What the verifier keeps in the profile between runs: the salt the IPFS
// node's partition keys are made with, the newest
// checkpoint the light client verified, a beacon server found unreachable lately, the highest IPNS sequence seen per
// key, the highest Swarm feed index seen per feed, and the address scheme each
// `.eth` name's content was last found under. A missing or corrupt
// file reads as empty, never as an error.

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { whileHeld, writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { MAX_ADDRESS_NAME } from '../../protocols/address.js'
import { FloorFile } from './floor-file.js'
import { readKeptJson } from './kept-json.js'
import { FUTURE_TOLERANCE_SECONDS, parseCheckpoint, parseStoredCheckpoint } from './checkpoint.js'
import type { Checkpoint, StoredCheckpoint } from './checkpoint.js'

export { DECIMAL } from './floor-file.js'

/** How long a beacon server found unreachable is held back: past it, one start pays for finding it so again. */
export const SILENT_BEACON_MS = 60 * 60_000

/** Kept at once; the least recently touched dropped first. Any page can
 * make the host resolve any number of `.eth`/IPNS names, so this rollback
 * floor must not grow with however many it asks for. The size is what it
 * costs such a page to push one name's floor out: that many other valid
 * IPNS names, each resolved. About 120 bytes each on disk. */
export const MAX_IPNS_KEYS = 4096
/** Same bound for feeds, and for the same reason: any page can make the host follow any number of Swarm feeds. */
export const MAX_FEEDS = 4096
/** Same bound for `.eth` names, and for the same reason: any page can make the host mount any number of names. A name dropped shows its default scheme until it is next mounted. */
export const MAX_NAME_SCHEMES = 4096

/** An IPNS key, spelled the way `resolveIpnsKey` (ipfs/ipns.ts) parses one:
 * a base36 CID whose multihash is an inlined public key (identity) or a
 * hash of one (sha2-256) -- nothing else names an IPNS key, so nothing else
 * is worth a floor entry. Checked again here, independently of the process
 * that reported it: this store does not assume its caller already did. */
function isIpnsKey (key: string): boolean {
  try {
    const code = CID.parse(key, base36).multihash.code
    return code === 0x00 || code === 0x12
  } catch {
    return false
  }
}

/** A feed key: its owner (20 bytes) and topic (32 bytes) in lowercase hex, which is what `swarm/feed.ts` keys a floor by. */
function isFeedKey (key: string): boolean {
  return /^[0-9a-f]{40}\/[0-9a-f]{64}$/.test(key)
}

/** A `.eth` name in the one spelling `ProtocolAddresses` reads a host as, since that is what looks a scheme up. */
function isTopLevelDomainName (key: string): boolean {
  if (key.length > MAX_ADDRESS_NAME) return false
  const served = BUILTIN_ADDRESSES.servedName(key)
  return served !== undefined && served.namespace.startsWith('.') && served.name === key
}

/** A scheme some built-in protocol serves, and a new one replaces the kept one: a name that moves networks is shown by where it is now. */
const SERVED_SCHEME = {
  valid: (value: string): boolean => BUILTIN_ADDRESSES.servesScheme(value),
  replaces: (): boolean => true
}

/** Whether what is kept of a beacon server is of `server` and still stands. A time after now (a clock set back) counts as none. */
function lately (kept: unknown, server: string, now: number): boolean {
  const { server: of, at } = (kept ?? {}) as { server?: unknown, at?: unknown }
  return of === server && typeof at === 'number' && now >= at && now - at < SILENT_BEACON_MS
}

/** The salt the file's text holds, or nothing when it is damaged. */
function saltIn (text: string): string | undefined {
  try {
    const { salt } = (JSON.parse(text) ?? {}) as { salt?: unknown }
    return typeof salt === 'string' && /^[0-9a-f]{64}$/.test(salt) ? salt : undefined
  } catch {
    return undefined
  }
}

export class VerifierStore {
  private unkeptSalt: string | undefined
  /** The salt once read or written, so that one run never mixes two. */
  private salt: string | undefined
  private readonly checkpointPath: string
  private readonly saltPath: string
  private readonly silentPath: string
  private readonly cutPath: string
  private readonly dir: string
  private readonly sequences: FloorFile
  private readonly feeds: FloorFile
  private readonly nameSchemes: FloorFile

  /** The directory in the profile everything this keeps, and the verifier host's Swarm chunk files, are in. */
  get directory (): string {
    return this.dir
  }

  constructor (dir: string) {
    this.checkpointPath = join(dir, 'checkpoint.json')
    this.saltPath = join(dir, 'ipfs-node-partition-salt.json')
    this.silentPath = join(dir, 'silent-beacon.json')
    this.cutPath = join(dir, 'cut-beacon.json')
    this.dir = dir
    this.sequences = new FloorFile(dir, join(dir, 'ipns-sequences.json'), isIpnsKey, MAX_IPNS_KEYS, 'IPNS sequences')
    this.feeds = new FloorFile(dir, join(dir, 'swarm-feed-indexes.json'), isFeedKey, MAX_FEEDS, 'Swarm feed indexes')
    this.nameSchemes = new FloorFile(dir, join(dir, 'name-schemes.json'), isTopLevelDomainName, MAX_NAME_SCHEMES, 'name schemes', SERVED_SCHEME)
  }

  /** Whether `server` was found to stop part way through a long answer within the last `SILENT_BEACON_MS`. */
  beaconCut (server: string, now = Date.now()): boolean {
    return lately(readKeptJson(this.cutPath), server, now)
  }

  /** Remembers that it was, as `saveBeaconSilent` does. Nothing takes it back but time: a short answer from it says nothing of a long one. */
  saveBeaconCut (server: string, now = Date.now()): void {
    this.keepFound(this.cutPath, server, now)
  }

  /** What the light client's host said of `server`: out of reach or not, and cut short when it was. */
  saveBeaconFound (server: string, silent: boolean, cut: boolean): void {
    this.saveBeaconSilent(server, silent)
    if (cut) this.saveBeaconCut(server)
  }

  private keepFound (path: string, server: string, now: number): void {
    try {
      mkdirSync(this.dir, { recursive: true })
      writeFileAtomic(path, JSON.stringify({ server, at: now }))
    } catch (error) {
      console.error('[verifier] could not keep what was learned of a beacon server:', error)
    }
  }

  /** Whether `server` was found unreachable within the last `SILENT_BEACON_MS`. A time after now (a clock set back) counts as none. */
  beaconSilent (server: string, now = Date.now()): boolean {
    return lately(readKeptJson(this.silentPath), server, now)
  }

  /** Remembers that `server` could not be reached, or forgets it. Only a server's address and the time are kept, and a profile that cannot be written to is no error. */
  saveBeaconSilent (server: string, silent: boolean, now = Date.now()): void {
    if (silent) {
      this.keepFound(this.silentPath, server, now)
      return
    }
    try {
      if ((readKeptJson(this.silentPath) as { server?: unknown } | null | undefined)?.server === server) {
        rmSync(this.silentPath, { force: true })
      }
    } catch (error) {
      console.error('[verifier] could not keep what was learned of a beacon server:', error)
    }
  }

  checkpoint (): StoredCheckpoint | undefined {
    return parseStoredCheckpoint(readKeptJson(this.checkpointPath))
  }

  /**
   * Keeps only a newer one: a host reporting an older checkpoint must not
   * age the install. One dated after `nowSeconds` is refused, since it would
   * block every later save and then age out with nothing to replace it.
   */
  saveCheckpoint (checkpoint: Checkpoint, nowSeconds: number): void {
    this.write(checkpoint, undefined, nowSeconds)
  }

  /**
   * The same, for a checkpoint fetched at run time: kept with the servers that agreed on it, until the light client stores a
   * newer one of its own. A stored checkpoint whose root is in `unserved` (the beacon server has no bootstrap for it) is
   * replaced even by one that is not newer, since it can start nothing.
   */
  saveFetchedCheckpoint (checkpoint: Checkpoint, servers: readonly string[], nowSeconds: number, unserved: ReadonlySet<string> = new Set()): void {
    this.write(checkpoint, servers, nowSeconds, unserved)
  }

  private write (checkpoint: Checkpoint, fetchedFrom: readonly string[] | undefined, nowSeconds: number, unserved: ReadonlySet<string> = new Set()): void {
    if (parseCheckpoint(checkpoint) === undefined || checkpoint.timestamp > nowSeconds + FUTURE_TOLERANCE_SECONDS) return
    const current = this.checkpoint()
    if (current !== undefined && current.timestamp >= checkpoint.timestamp && !unserved.has(current.root)) return
    mkdirSync(this.dir, { recursive: true })
    writeFileAtomic(this.checkpointPath, JSON.stringify(fetchedFrom === undefined ? { root: checkpoint.root, timestamp: checkpoint.timestamp } : { root: checkpoint.root, timestamp: checkpoint.timestamp, fetchedFrom }))
  }

  /** The IPNS floors, from memory once loaded (see `FloorFile.all`). */
  ipnsSequences (): Record<string, string> {
    return this.sequences.all()
  }

  /** Keeps the highest per key, up to `MAX_IPNS_KEYS`; the write to disk is debounced, never one fsync per call. */
  saveIpnsSequence (key: string, sequence: string): void {
    this.sequences.save(key, sequence)
  }

  /** Highest Swarm feed update index seen, keyed `<owner>/<topic>`. */
  swarmFeedIndexes (): Record<string, string> {
    return this.feeds.all()
  }

  saveSwarmFeedIndex (feed: string, index: string): void {
    this.feeds.save(feed, index)
  }

  /** The address scheme the content of a `.eth` name was last found under, from memory once loaded. */
  nameScheme (name: string): string | undefined {
    return this.nameSchemes.get(name)
  }

  /** Whether the name's kept scheme changed, so the shell knows to show it again. The write to disk is debounced. */
  saveNameScheme (name: string, scheme: string): boolean {
    return this.nameSchemes.save(name, scheme)
  }

  /**
   * The random bytes, in hex, that the IPFS node's store keys are made with (`verifier-host/partition-key.ts`): made
   * once per profile and kept here, and handed to the verifier host alone. Replaced by `rotatePartitionSalt`.
   */
  partitionSalt (): string {
    // Once a salt was given out for the run, the kept one is not mixed in: names opened under it stay found.
    if (this.unkeptSalt !== undefined) return this.unkeptSalt
    try {
      return this.storedSalt()
    } catch (error) {
      // A full, read-only or unreadable profile: a salt for this run, so that names still open; what is kept under it is not found again.
      console.warn('[verifier] could not keep or read the partition salt:', error)
      return (this.unkeptSalt = randomBytes(32).toString('hex'))
    }
  }

  /** Makes a new salt only when the file is missing or holds none: a read that fails throws, since a new salt would leave what was kept under the old one out of reach. */
  private storedSalt (): string {
    if (this.salt !== undefined) return this.salt
    let text: string
    try {
      text = whileHeld(() => readFileSync(this.saltPath, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return this.rotatePartitionSalt()
    }
    const kept = saltIn(text)
    return kept === undefined ? this.rotatePartitionSalt() : (this.salt = kept)
  }

  /**
   * Where the verifier host keeps Swarm chunks and the salt it keys them with, or nothing when the profile cannot
   * hold a salt: the chunks are an optimisation, and a profile that cannot be written to must not stop a host starting.
   */
  swarmChunks (): { readonly dir: string, readonly salt: string } | undefined {
    try {
      return { dir: this.dir, salt: this.storedSalt() }
    } catch {
      return undefined
    }
  }

  /** A new salt, so what the node kept under the old one can no longer be asked for: used when browsing data is cleared. */
  rotatePartitionSalt (): string {
    const salt = randomBytes(32).toString('hex')
    mkdirSync(this.dir, { recursive: true })
    writeFileAtomic(this.saltPath, JSON.stringify({ salt }))
    this.unkeptSalt = undefined
    return (this.salt = salt)
  }

  /** Forgets every name's scheme, so each shows its default until it is next mounted. The file is emptied before this resolves. */
  async forgetNameSchemes (): Promise<void> {
    await this.nameSchemes.clear()
  }

  /** Writes whatever is pending right now, instead of waiting out the debounce. Used by tests; `flushSync` is what quit calls, since nothing after `will-quit` can be awaited. */
  async flush (): Promise<void> {
    await this.sequences.flush()
    await this.feeds.flush()
    await this.nameSchemes.flush()
  }

  flushSync (): void {
    this.sequences.flushSync()
    this.feeds.flushSync()
    this.nameSchemes.flushSync()
  }
}
