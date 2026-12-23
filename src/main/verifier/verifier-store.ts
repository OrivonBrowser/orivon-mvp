// What the verifier keeps in the profile between runs: the salt every partition key is made with
// and what each top-level-domain name is shown under: the scheme of the source its records were
// last tried on. A missing or corrupt file reads as empty, never as an error.

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { MAX_ADDRESS_NAME, isShownScheme, ADDRESSES } from '../../protocols/address.js'
import { retiredSpaces } from './retired-spaces.js'
import { CodePartitions } from './code-partitions.js'
import { FloorFile } from './floor-file.js'
import { readKeptJson } from './kept-json.js'
import { SiteIds } from './site-ids.js'

/** Kept at once; the least recently touched dropped first. Any page can make the host mount any number of names, so this must not grow with however many it asks for. A name dropped shows its default scheme until it is next mounted. */
export const MAX_NAME_SCHEMES = 4096

/** A `.eth` name in the one spelling `ProtocolAddresses` reads a host as, since that is what looks a scheme up. */
function isTopLevelDomainName (key: string): boolean {
  if (key.length > MAX_ADDRESS_NAME) return false
  const served = ADDRESSES.servedName(key)
  return served !== undefined && served.namespace.startsWith('.') && served.name === key
}

/** What a name is shown under (a scheme word, or `PLAIN_ORIGIN`), and a new one replaces the kept one: a name that moves networks is shown by where it is now. */
const SHOWN_SCHEME = {
  valid: isShownScheme,
  replaces: (): boolean => true
}

export class VerifierStore {
  private unkeptSalt: string | undefined
  private unkeptScopeSalt: string | undefined
  private readonly saltPath: string
  private readonly keyScopeSaltPath: string
  private readonly dir: string
  private readonly nameSchemes: FloorFile
  /** What main remembers about the partitions it names for sites' code: their generations, and who asked the node to keep something. Emptied with the salt. */
  readonly codePartitions: CodePartitions
  /** The ids of the sites the integrations are handed: kept across a clear of cached data, ended by the Delete that retires a site's partition. */
  readonly siteIds: SiteIds

  /** The directory in the profile everything this keeps is in. */
  get directory (): string {
    return this.dir
  }

  constructor (dir: string) {
    this.saltPath = join(dir, 'ipfs-node-partition-salt.json')
    this.keyScopeSaltPath = join(dir, 'key-scope-salt')
    this.dir = dir
    this.nameSchemes = new FloorFile(dir, join(dir, 'name-schemes.json'), isTopLevelDomainName, MAX_NAME_SCHEMES, 'name schemes', SHOWN_SCHEME)
    this.codePartitions = new CodePartitions(dir, () => this.partitionSalt())
    this.codePartitions.onRetired = (stamp) => { retiredSpaces.tell([stamp]) }
    this.siteIds = new SiteIds(dir, () => this.keyScopeSalt())
    this.codePartitions.onRetire = (principal, profile) => { this.siteIds.end(principal, profile) }
  }

  /** Every name's kept scheme, for a host that starts: its own pages spell a name by it. */
  allNameSchemes (): Record<string, string> {
    return this.nameSchemes.all()
  }

  /** What a top-level-domain name is shown under (the scheme of the source its records were last tried on, or `PLAIN_ORIGIN`), from memory once loaded; undefined while none is known. */
  nameScheme (name: string): string | undefined {
    return this.nameSchemes.get(name)
  }

  /** Whether the name's kept scheme changed, so the shell knows to show it again. The write to disk is debounced. */
  saveNameScheme (name: string, scheme: string): boolean {
    return this.nameSchemes.save(name, scheme)
  }

  /** Records what a host reported for a name: an empty scheme forgets it, any other keeps it; whether the kept scheme changed. */
  recordNameScheme (name: string, scheme: string): boolean {
    return scheme === '' ? this.forgetNameScheme(name) : this.saveNameScheme(name, scheme)
  }

  /** Forgets the scheme kept for one name, so it shows as the bare name; whether one was kept. The write to disk is debounced. */
  forgetNameScheme (name: string): boolean {
    return this.nameSchemes.delete(name)
  }

  /**
   * The random bytes, in hex, that the store keys of every partition are made with (`verifier-host/partition-key.ts`): made
   * once per profile and kept here, and handed to the verifier host alone. Replaced by `rotatePartitionSalt`. The file's name is a stored name: the salt of an existing profile is read from it.
   */
  partitionSalt (): string {
    try {
      return this.storedSalt()
    } catch (error) {
      // A full or read-only profile: a salt for this run, so that names still open; what is kept under it is not found again.
      if (this.unkeptSalt === undefined) console.warn('[verifier] could not keep the partition salt:', error)
      return (this.unkeptSalt ??= randomBytes(32).toString('hex'))
    }
  }

  private storedSalt (): string {
    const kept = readKeptJson(this.saltPath)
    if (typeof kept === 'object' && kept !== null && typeof (kept as { salt?: unknown }).salt === 'string' && /^[0-9a-f]{64}$/.test((kept as { salt: string }).salt)) return (kept as { salt: string }).salt
    return this.writeNewSalt()
  }

  /**
   * The random bytes, in hex, that the keys of a site's lasting address are scoped with (`verifier-host/partition-key.ts`
   * `keyScopeOf`): made once per profile in a file of its own and handed to the verifier host alone. Nothing replaces or deletes it:
   * clearing cached data replaces `partitionSalt` and deletes the node's cache, and the keys a site's lasting address is made of are not cache.
   */
  keyScopeSalt (): string {
    let kept: string | undefined
    try {
      kept = readFileSync(this.keyScopeSaltPath, 'utf8').trim()
    } catch (error) {
      if ((error as { code?: unknown }).code !== 'ENOENT') throw error
    }
    if (kept !== undefined) {
      // A file that is there and makes no sense is not replaced: a new salt would name every key the old one reached as another site's.
      if (/^[0-9a-f]{64}$/.test(kept)) return kept
      throw new Error('the key scope salt file is not a salt; it is left as it is')
    }
    const salt = this.unkeptScopeSalt ?? randomBytes(32).toString('hex')
    try {
      mkdirSync(this.dir, { recursive: true })
      writeFileAtomic(this.keyScopeSaltPath, salt)
    } catch (error) {
      // As with the partition salt, a salt for this run. No file is there, so no key was made with another.
      if (this.unkeptScopeSalt === undefined) console.warn('[verifier] could not keep the key scope salt:', error)
      this.unkeptScopeSalt = salt
    }
    return salt
  }

  /** A new salt, so what the node kept under the old one can no longer be asked for: used when browsing data is cleared. It empties `codePartitions` too. */
  rotatePartitionSalt (): string {
    const salt = this.writeNewSalt()
    // The generations are keyed with the old salt, and the record names files that lived in the node's database, which clearing cached data deletes.
    this.codePartitions.clear()
    return salt
  }

  private writeNewSalt (): string {
    const salt = randomBytes(32).toString('hex')
    mkdirSync(this.dir, { recursive: true })
    writeFileAtomic(this.saltPath, JSON.stringify({ salt }))
    return salt
  }

  /** Forgets every name's scheme, so each shows its default until it is next mounted. The file is emptied before this resolves. */
  async forgetNameSchemes (): Promise<void> {
    await this.nameSchemes.clear()
  }

  /** Writes whatever is pending right now, instead of waiting out the debounce. Used by tests; `flushSync` is what quit calls, since nothing after `will-quit` can be awaited. */
  async flush (): Promise<void> {
    await this.nameSchemes.flush()
  }

  flushSync (): void {
    this.nameSchemes.flushSync()
  }
}
