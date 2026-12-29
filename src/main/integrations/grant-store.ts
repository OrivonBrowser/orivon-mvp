// The record of what a person accepted for each installed integration (`integrations/grants.json`, version 1), keyed by
// the integration's principal. Read once as untrusted text, written whole and atomically after every change. A private
// session reads the records it was copied, keeps every change in memory and writes nothing. A record of an integration
// offered from a loopback or plain-http origin is never written (T13c). What the file holds that this build does not
// understand is kept as the file has it and written back in its place (`unread-grants.ts`).
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileBehind } from '../../broker/adapters/write-behind.js'
import { isPersistableOrigin } from '../../broker/policy/origin.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { StopReason } from '../../integrations/publisher.js'
import { hasOwnPrincipal } from '../../integrations/grant-record.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { MAX_ROWS } from './entry-codec.js'
import type { UnreadHold } from './entry-codec.js'
import { GRANTS_FILE, INTEGRATIONS_DIR, readStoredFile } from './stored-file.js'
import type { Log } from './stored-file.js'
import type { KeptNaming, KeptSite, SetAsideCopy } from './kept-grants.js'
import { copyGrantsAside, heldBesides as heldBesidesIn, keptSitesOf, namesSite, principalsKeptFor, setAsideCopiesIn } from './kept-grants.js'
import { noteGrantsPastCap, noteKeptGrants } from './unread-problems.js'
import { NO_GRANT_LAYOUT, composeGrants, keepGrantExtras, keepUnreadGrants } from './unread-grants.js'
import type { GrantLayout } from './unread-grants.js'
import { parseGrants } from './grant-parse.js'

export { grantOf, parseGrants } from './grant-parse.js'
export type { ParsedGrants } from './grant-parse.js'

const FILE_VERSION = 1

/** The records of the profile folder `userData`, read without a store; the records a private session is copied from. */
export function readStoredGrants (userData: string, log: Log = () => {}): readonly IntegrationGrant[] {
  const read = readStoredFile(join(userData, INTEGRATIONS_DIR, GRANTS_FILE), FILE_VERSION, log, { setAside: false })
  return read.kind === 'read' ? parseGrants(read.file.grants).grants : []
}

/** The records of the folder `userData`, or undefined when the file is not there or cannot be read as a file of this version: unlike `readStoredGrants`, what it does not say is not read as "no records". */
export function readStoredGrantsIfPresent (userData: string, log: Log = () => {}): readonly IntegrationGrant[] | undefined {
  const read = readStoredFile(join(userData, INTEGRATIONS_DIR, GRANTS_FILE), FILE_VERSION, log, { setAside: false })
  return read.kind === 'read' ? parseGrants(read.file.grants).grants : undefined
}

export const serializeGrants = (grants: readonly IntegrationGrant[]): string => JSON.stringify({ version: FILE_VERSION, grants })

/** The change could not be kept. */
export class GrantStoreError extends Error {}

export interface GrantStoreOptions {
  /** False for a private session: the file is read and nothing is written. */
  readonly writable: boolean
  readonly log?: Log
}

export class GrantStore {
  readonly #path: string
  readonly #writable: boolean
  readonly #log: Log
  #grants: Map<Principal, IntegrationGrant> | undefined
  #held: string | undefined
  /** The records of the file this build could not read, and where they stand among the ones it could. */
  #layout: GrantLayout = NO_GRANT_LAYOUT
  #whole = true
  /** Whether every item the last read left out was kept as the file has it and names a site: the records of every other site were all read. */
  #wholeBesidesKept = true
  /** The file is there and this build cannot use it as a whole: it is copied beside itself, read as empty, and never written over. */
  #blocked = false
  #stopped: ReadonlySet<Principal> | undefined
  /** Principals stopped in memory because the disk refused the record that says so, with the reason; they read as stopped until a record is kept for them, or for good when the reason is an update taken back. */
  readonly #forced = new Map<Principal, StopReason>()
  readonly #listeners = new Set<(principal: Principal) => void>()

  constructor (userData: string, options: GrantStoreOptions) {
    this.#path = join(userData, INTEGRATIONS_DIR, GRANTS_FILE)
    this.#writable = options.writable
    this.#log = options.log ?? ((message: string) => { console.warn(message) })
  }

  get (principal: Principal): IntegrationGrant | undefined {
    return this.#loaded().get(principal)
  }

  /**
   * Whether the file is there and cannot be used, so no record of a site that is kept can be put or forgotten. A record of an address that is not kept
   * (a loopback or plain-http origin) is held in memory as it always is, for this run only.
   */
  get blocked (): boolean {
    this.#loaded()
    return this.#blocked
  }

  list (): readonly IntegrationGrant[] {
    return [...this.#loaded().values()]
  }

  /** The principals whose integration waits for the person to accept its publisher. The same set is answered until a record changes. */
  stopped (): ReadonlySet<Principal> {
    this.#stopped ??= new Set([...this.#loaded().values()].flatMap((grant) => grant.stopped === undefined && !this.#forced.has(grant.principal) ? [] : [grant.principal]))
    return this.#stopped
  }

  /** Keeps `grant`, replacing the record of its principal. Throws `GrantStoreError`, having changed nothing, when it cannot be written. */
  put (grant: IntegrationGrant): void {
    if (!hasOwnPrincipal(grant)) throw new GrantStoreError('the record names a principal its origin and declaration do not make')
    this.#refuseKept([grant])
    const next = new Map(this.#loaded())
    next.set(grant.principal, grant)
    this.#commit(next, grant.principal)
  }

  /**
   * Reads `principal` as stopped though its record could not be written; the next record kept for it replaces this, but for a stop whose reason is `update-undone`: the ledger, the standards and the
   * kinds went back while the record holds what the update wrote, so no write of the record ends that stop, and only forgetting the record does. No other reason replaces it, for it alone says that.
   */
  forceStopped (principal: Principal, reason: StopReason): void {
    if (!this.#loaded().has(principal) || this.#forced.get(principal) === 'update-undone') return
    this.#forced.set(principal, reason)
    this.#stopped = undefined
    for (const listener of [...this.#listeners]) listener(principal)
  }

  /** Why `principal` reads as stopped when only memory says so, or undefined when it is not, or a record says so. */
  forcedStop (principal: Principal): StopReason | undefined {
    return this.#forced.get(principal)
  }

  /** Keeps every record of `grants` in one write: all of them change or none does. Throws `GrantStoreError`, having changed nothing, when it cannot be written. */
  putAll (grants: readonly IntegrationGrant[]): void {
    if (grants.length === 0) return
    if (!grants.every(hasOwnPrincipal)) throw new GrantStoreError('a record names a principal its origin and declaration do not make')
    this.#refuseKept(grants)
    const next = new Map(this.#loaded())
    for (const grant of grants) next.set(grant.principal, grant)
    this.#commit(next, grants[0]!.principal, grants.slice(1).map((grant) => grant.principal))
  }

  /** Forgets the record of a principal; false when there was none. Throws `GrantStoreError`, having changed nothing, when it cannot be written. */
  delete (principal: Principal): boolean {
    if (!this.#loaded().has(principal)) return false
    const next = new Map(this.#loaded())
    next.delete(principal)
    this.#commit(next, principal)
    return true
  }

  /**
   * Whether the file held every record of the site `origin` when it was read: it was read whole, or every item left out was kept as the file has it and
   * names a site, and `origin` is not one of them. A record kept for another site says nothing about this one; a record that names no site, or an item
   * that was left out and not kept, may be anyone's, so it is true for no site then.
   */
  readWholeFor (origin: string): boolean {
    this.#loaded()
    return this.#whole || (this.#wholeBesidesKept && !this.holdsUnreadable(origin))
  }

  /** How many more records `grants.json` may hold: it holds at most `MAX_ROWS`, the records this build cannot read counting as much as the others. */
  roomForRecords (): number {
    this.#loaded()
    return Math.max(0, MAX_ROWS - this.#layout.order.length - this.#layout.unread.length)
  }

  /** Whether a record this build could not read is kept for the site `origin`, or names no site and may be anyone's: the site holds something here whatever `list` says. */
  holdsUnreadable (origin: string): boolean {
    this.#loaded()
    return this.#layout.unread.some((kept) => kept.origins.length === 0 || kept.origins.includes(origin))
  }

  /** The sites records this build could not read are kept for, by the origin the registry spells, in that order. A record that names two sites is counted for each, and each lists the other. */
  keptSites (): readonly KeptSite[] {
    this.#loaded()
    return keptSitesOf(this.#layout.unread)
  }

  /** What each record that names the site `origin` names, one entry for each: the records a set-aside for it takes. A record that names no site is none of them; with `null` they are the only ones. */
  keptNamingFor (origin: string | null): readonly KeptNaming[] {
    this.#loaded()
    return this.#layout.unread.filter((kept) => namesSite(kept, origin)).map(({ origins, principals, unnamed }) => ({ origins, principals, unnamed }))
  }

  /** Whether a record a set-aside for the site `origin` leaves alone holds it too: one past the cap, or one that names no site. No record holds every site beside the ones that name none. */
  staysAfterSetAside (origin: string | null): boolean {
    this.#loaded()
    return this.#layout.unread.some((kept) => !namesSite(kept, origin) && (kept.origins.length === 0 || (origin !== null && kept.origins.includes(origin))))
  }

  /** Whether a record that does not name the site `besides` still holds `principal`: what would stay held once the records of `besides` are set aside. */
  heldBesides (besides: string | null, principal: Principal): boolean {
    this.#loaded()
    return heldBesidesIn(this.#layout.unread, besides, principal)
  }

  /**
   * Sets aside the records kept for the site `origin` (with `null`, the records that name no site), on the person's say and by no other way: the file is copied to `grants.set-aside-<at>.json` beside it (forced
   * to disk and read back), `beforeWrite` runs, then the file is written without them. Throws `GrantStoreError`, leaving the file as it was and no copy, when the site
   * has none, in a private session, when the copy fails, when `beforeWrite` throws and when the write fails; what `beforeWrite` did before a refusal is not undone.
   */
  setAsideKept (origin: string | null, at: number, beforeWrite?: () => void): { readonly records: number, readonly copy: string } {
    const held = this.#loaded()
    const going = this.#layout.unread.filter((kept) => namesSite(kept, origin))
    if (going.length === 0) throw new GrantStoreError('no record this build cannot read is kept for that site')
    if (!this.#writable) throw new GrantStoreError('a private window writes nothing')
    const copied = copyGrantsAside(this.#path, at, (message) => new GrantStoreError(message))
    const before = this.#layout
    try {
      beforeWrite?.()
      this.#layout = { ...before, unread: before.unread.filter((kept) => !going.includes(kept)) }
      this.#write(held)
    } catch (error) {
      this.#layout = before
      copied.remove()
      throw error instanceof GrantStoreError ? error : new GrantStoreError(`nothing was set aside: ${String(error)}`)
    }
    this.#whole = this.#whole || (this.#wholeBesidesKept && this.#layout.unread.length === 0)
    return { records: going.length, copy: copied.copy }
  }

  /** The copies of grants.json that `setAsideKept` kept in the folder of the file, the newest first. */
  setAsideCopies (): readonly SetAsideCopy[] { return setAsideCopiesIn(dirname(this.#path)) }

  /**
   * How the records kept hold the integration `id` (`<origin>#<declarationId>`), which is the principal it runs as: by a record this build could not
   * read, or only by readable ones past the cap; undefined when none does.
   */
  holdFor (id: string): UnreadHold | undefined {
    this.#loaded()
    const holders = this.#layout.unread.filter((kept) => kept.principals.includes(`integration:${id}`))
    if (holders.length === 0) return undefined
    return holders.every((kept) => kept.past === true) ? 'past-cap' : 'unreadable'
  }

  /**
   * How the records kept hold the site `origin`: by a record this build could not read, or one that names no site, or only by readable ones past the cap;
   * undefined when none does. It is `holdsUnreadable` with the reason.
   */
  holdForOrigin (origin: string): UnreadHold | undefined {
    this.#loaded()
    const holders = this.#layout.unread.filter((kept) => kept.origins.length === 0 || kept.origins.includes(origin))
    if (holders.length === 0) return undefined
    return holders.every((kept) => kept.past === true) ? 'past-cap' : 'unreadable'
  }

  /** Whether a record is kept for the integration `id` that this build does not act on, whichever the reason. */
  holdsUnreadableId (id: string): boolean { return this.holdFor(id) !== undefined }

  /**
   * The principals the records kept for the site `origin` name, and whether one of them names a site but no principal, or names no site at all: then
   * which principals of the site are not held cannot be told. With `named`, a record that names no site is left out.
   */
  unreadPrincipalsOf (origin: string, named = false): { readonly principals: readonly Principal[], readonly unnamed: boolean } {
    this.#loaded()
    return principalsKeptFor(this.#layout.unread, origin, named)
  }

  /** The bundles the records this build could not read say they run from: the files of each are held. */
  unreadBundles (): ReadonlySet<string> {
    this.#loaded()
    return new Set(this.#layout.unread.flatMap((kept) => kept.bundleHash === undefined ? [] : [kept.bundleHash]))
  }

  /**
   * The bundles the records kept for the site `origin` say they run from: the site's files cannot move to another while one is named. A record that writes
   * its bundle in a form this build cannot read as text names the files the site is pinned to now, `current`, since nothing else can be told.
   */
  unreadBundlesOf (origin: string, current?: string): ReadonlySet<string> {
    this.#loaded()
    const named = this.#layout.unread.filter((kept) => kept.origins.includes(origin)).flatMap((kept) => kept.bundleHash !== undefined ? [kept.bundleHash] : kept.bundleUnreadable && current !== undefined ? [current] : [])
    return new Set(named)
  }

  /** Whether a record kept for the site `origin` says it runs from a bundle, whether or not this build can read which: the site's files cannot move for it. */
  keepsBundleOf (origin: string): boolean { return this.bundleHoldFor(origin) !== undefined }

  /** How the records kept for the site `origin` that say they run from a bundle hold it: by one this build could not read, or only by readable ones past the cap; undefined when none says so. */
  bundleHoldFor (origin: string): UnreadHold | undefined {
    this.#loaded()
    const holders = this.#layout.unread.filter((kept) => kept.origins.includes(origin) && (kept.bundleHash !== undefined || kept.bundleUnreadable))
    if (holders.length === 0) return undefined
    return holders.every((kept) => kept.past === true) ? 'past-cap' : 'unreadable'
  }

  /** Called with the principal after every change. Returns the removal. */
  onChange (listener: (principal: Principal) => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  #commit (next: Map<Principal, IntegrationGrant>, principal: Principal, others: readonly Principal[] = []): void {
    this.#write(next)
    this.#grants = next
    this.#stopped = undefined
    for (const changed of [principal, ...others]) {
      if (this.#forced.get(changed) !== 'update-undone' || !next.has(changed)) this.#forced.delete(changed)
      for (const listener of [...this.#listeners]) listener(changed)
    }
  }

  /** Refuses a record for a principal that a kept record names while no readable one is held: a second record beside the kept one would be read as a repeat of it. */
  #refuseKept (grants: readonly IntegrationGrant[]): void {
    const held = this.#loaded()
    const named = grants.find((grant) => !held.has(grant.principal) && this.#layout.unread.some((kept) => kept.principals.includes(grant.principal)))
    if (named !== undefined) throw new GrantStoreError('grants.json holds a record for that principal that this build cannot read, and is not given a second')
  }

  /**
   * Reads the file. A record that does not hold is kept as the file has it, every object of the list, and counted in the log; so are the keys of a record
   * it reads that this build does not know. A file that cannot be used as a whole is copied beside itself and read as empty, and is never written over.
   */
  #loaded (): Map<Principal, IntegrationGrant> {
    if (this.#grants !== undefined) return this.#grants
    const read = readStoredFile(this.#path, FILE_VERSION, this.#log, { list: 'grants' })
    if (read.kind === 'unreadable') this.#blocked = true
    const list = read.kind === 'read' && Array.isArray(read.file.grants) ? read.file.grants as unknown[] : undefined
    const parsed = parseGrants(list)
    const unread = read.kind === 'read' && list !== undefined ? keepUnreadGrants(list, read.text, parsed.unread) : []
    const extras = read.kind === 'read' && list !== undefined ? keepGrantExtras(list, read.text, parsed.grants, parsed.indexes) : { extras: NO_GRANT_LAYOUT.extras, carried: NO_GRANT_LAYOUT.carried, top: '' }
    this.#layout = { unread, order: parsed.grants.map((grant) => grant.principal), ...extras }
    this.#whole = read.kind === 'absent' || (list !== undefined && parsed.dropped === 0)
    this.#wholeBesidesKept = read.kind === 'absent' || (list !== undefined && parsed.dropped === unread.length && unread.every((kept) => kept.origins.length > 0))
    const unreadable = unread.length - parsed.past
    if (unreadable > 0) this.#log(`[integrations] ${String(unreadable)} grant records this build cannot read are kept as the file has them`)
    if (parsed.past > 0) this.#log(`[integrations] ${String(parsed.past)} older grant records are past the ${String(MAX_ROWS)} this build reads, and are kept as the file has them and do not act`)
    noteKeptGrants(unreadable)
    noteGrantsPastCap(parsed.past)
    if (parsed.dropped - unread.length > 0) this.#log(`[integrations] ${String(parsed.dropped - unread.length)} grant records did not hold and were left out`)
    this.#held = composeGrants(parsed.grants, this.#layout).text
    this.#grants = new Map(parsed.grants.map((grant) => [grant.principal, grant]))
    this.#stopped = undefined
    return this.#grants
  }

  #write (next: ReadonlyMap<Principal, IntegrationGrant>): void {
    if (!this.#writable) return
    const persisted = [...next.values()].filter((grant) => isPersistableOrigin(grant.origin))
    if (persisted.length > this.#layout.order.length && persisted.length + this.#layout.unread.length > MAX_ROWS) throw new GrantStoreError('grants.json holds as many records as this build reads, counting the ones it cannot read')
    const composed = composeGrants(persisted, this.#layout)
    const { text } = composed
    if (text === this.#held) return
    if (this.#blocked) throw new GrantStoreError('grants.json cannot be used and is not written over')
    try {
      mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 })
      writeFileBehind(this.#path, text)
    } catch (error) {
      throw new GrantStoreError(`grants.json could not be written: ${String(error)}`)
    }
    this.#held = text
    this.#layout = composed.layout
  }
}
