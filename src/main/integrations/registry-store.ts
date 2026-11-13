// The registry of one profile on disk: `integrations/builtins.json`, what the person chose for each built-in row, and
// `integrations/installed.json`, the rows of the integrations they installed with the declaration each was accepted
// under. Both are version 1, read once as untrusted text and written whole and atomically. A private session reads the
// copies it was given and writes nothing. A row offered from a loopback or plain-http origin is never written (T13c):
// it holds until the browser quits. What `installed.json` holds that this build does not understand is kept as the file has it (`unread-rows.ts`).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isPersistableOrigin } from '../../broker/policy/origin.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { OTHER_NAMES_KEY } from '../../integrations/registry-model.js'
import { isEngineFirstNamespace, isReservedNamespace } from '../../integrations/reserved.js'
import { indexRevocations, subjectOfEntry } from '../../integrations/revocations.js'
import type { RevocationList } from '../../integrations/revocations.js'
import { revocationReasonOf } from '../../integrations/revoked-rows.js'
import { installedNamesDescriptor } from '../../protocols/installed-names.js'
import type { BlockedFile } from './blocked-lists.js'
import { MAX_ROWS, parseBuiltInChoices, parseHandBack, parseInstalledEntries, rowKey, serializeBuiltInChoices } from './entry-codec.js'
import type { BuiltInChoice, GroupRef, UnreadHold } from './entry-codec.js'
import { heldBesides as heldBesidesIn, keptSitesOf, namesSite } from './kept-grants.js'
import type { KeptNaming, KeptSite } from './kept-grants.js'
import { asGrants, copyRowsAside } from './kept-rows.js'
import { BUILTINS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR, readStoredFile } from './stored-file.js'
import type { Log, StoredFile } from './stored-file.js'
import { NO_LAYOUT, composeInstalled, keepExtras, keepUnread } from './unread-rows.js'
import { noteKeptRows, noteRowsPastCap } from './unread-problems.js'
import type { InstalledLayout } from './unread-rows.js'

const FILE_VERSION = 1

/** What the files hold. `handBack` is only ever in a private session's copy. */
export interface StoredRegistry {
  readonly choices: readonly BuiltInChoice[]
  readonly installed: readonly IntegrationEntry[]
  readonly handBack: readonly GroupRef[]
}

/** What `installed.json` of a folder holds: its rows, and the groups a private copy left without their active row. */
export interface InstalledFile {
  readonly entries: readonly IntegrationEntry[]
  readonly handBack: readonly GroupRef[]
}

/** What a save is given: the choices for the built-ins and the rows. */
export interface Saved {
  readonly choices: readonly BuiltInChoice[]
  readonly installed: readonly IntegrationEntry[]
}

/** The change could not be kept. */
export class RegistryStoreError extends Error {}

export interface RegistryStoreOptions {
  /** False for a private session: the files are read and nothing is written. */
  readonly writable: boolean
  readonly log?: Log
}

/** Whether a row survives a restart: an installed row, offered from an origin a grant may be kept for. */
export function isKept (entry: IntegrationEntry): boolean {
  return !entry.builtIn && entry.origin !== undefined && isPersistableOrigin(entry.origin)
}

/** `installed.json` of the folder `userData`, read without a store; what a private session is copied from. A file that is not there or cannot be used as one is read as no rows. */
export function readInstalledFile (userData: string, log: Log = () => {}): InstalledFile {
  return readInstalledFileIfPresent(userData, log) ?? { entries: [], handBack: [] }
}

/**
 * `installed.json` of the folder `userData`, or undefined when it is not there or cannot be used: it is not a file of this version, or holds no
 * list of rows. Nothing is set aside or written. A caller that must not take a file it cannot use for a profile that has no rows reads this one.
 */
export function readInstalledFileIfPresent (userData: string, log: Log = () => {}): InstalledFile | undefined {
  const read = readStoredFile(join(userData, INTEGRATIONS_DIR, INSTALLED_FILE), FILE_VERSION, log, { setAside: false, list: 'entries' })
  return read.kind === 'read' ? { entries: parseInstalledEntries(read.file.entries).entries, handBack: parseHandBack(read.file.handBack) } : undefined
}

/** The rows of the profile folder `userData`, read without a store. */
export const readInstalledEntries = (userData: string, log: Log = () => {}): readonly IntegrationEntry[] => readInstalledFile(userData, log).entries

/** Why Orivon turned a row off, or undefined when the revocation list in force does not name it (`IntegrationsService.revocationOf`). */
export type RevocationOf = (entry: IntegrationEntry) => string | undefined

/** Whether a name resolver row's namespace may be routed or claimed, whatever state the row is in. `why` is set when the row was refused for a reason worth telling; a row this does not concern has none. */
export type ResolverRowVerdict =
  | { readonly routable: true }
  | { readonly routable: false, readonly why?: string }

/**
 * The one check a name resolver row passes before its namespace is routed, so every read of the registry agrees: a row that is not a resolver is not
 * routed; an installed row with no publisher to check, that `revocationOf` turns off, whose namespace is reserved or one Orivon cannot route is refused, each
 * on its own. A built-in has no publisher and is never revoked, so only its namespace is judged, like any row's, and the engine row of a group passes with
 * the group. The namespace may be `*`, every other name, or a top-level domain ICANN delegates. A row that is off is routed: the namespace is not given back to
 * the network by the switch.
 */
export function routableResolverRow (entry: IntegrationEntry, revocationOf: RevocationOf): ResolverRowVerdict {
  if (entry.type !== 'name-resolution') return { routable: false }
  if (!entry.builtIn) {
    if (subjectOfEntry(entry) === undefined) return { routable: false, why: 'it has no publisher to check against the revocation list' }
    const revoked = revocationOf(entry)
    if (revoked !== undefined) return { routable: false, why: `it is revoked (${revoked})` }
  }
  if (isReservedNamespace(entry.key)) return { routable: false, why: 'the name is reserved' }
  if (entry.key !== OTHER_NAMES_KEY && installedNamesDescriptor([entry.key], []) === undefined) return { routable: false, why: 'Orivon cannot route that name' }
  return { routable: true }
}

/**
 * Whether an installed row's namespace is one the address table maps at launch and claims while the browser runs: a namespace the internet's DNS does not
 * answer. A built-in protocol declares its own names, and a name the internet's DNS answers (`.com`, every other name) is never mapped or claimed there, since
 * a claim would hold every host under it to this run's certificate.
 */
const inAddressTable = (entry: IntegrationEntry): boolean => !entry.builtIn && !isEngineFirstNamespace(entry.key)

/** The namespaces of the installed rows `routableResolverRow` passes that the address table holds, each once, in the order of the rows. */
export function claimedNamespacesOf (entries: readonly IntegrationEntry[], revocationOf: RevocationOf): string[] {
  const namespaces = new Set<string>()
  for (const entry of entries) if (inAddressTable(entry) && routableResolverRow(entry, revocationOf).routable) namespaces.add(entry.key)
  return [...namespaces]
}

/**
 * The namespaces of the installed name-resolution rows that may be mapped, in any state, read straight from disk and synchronously, for
 * the one caller that must know them before Electron is ready (the verifier's host-resolver rules, whose value is a
 * command-line switch). Each row passes `routableResolverRow` against `revocations`, as the service gives it to everything
 * else; one it refuses is left out on its own, never the list, and logged. A row of a stopped integration reads as off in the
 * service and is mapped here as there, since an off row is mapped. A private session reads the folder it was copied into, which
 * holds only the rows allowed in private windows, so the service's own private view leaves nothing more out.
 */
export function readInstalledNamespacesBeforeReady (userData: string, revocations: RevocationList, log: Log = () => {}): readonly string[] {
  const index = indexRevocations(revocations)
  const namespaces = new Set<string>()
  for (const entry of readInstalledEntries(userData, log)) {
    if (!inAddressTable(entry)) continue
    const verdict = routableResolverRow(entry, (row) => revocationReasonOf(index, row))
    if (verdict.routable) namespaces.add(entry.key)
    else if (verdict.why !== undefined) log(`[integrations] the namespace ${entry.key} of ${entry.id} was not routed at launch: ${verdict.why}`)
  }
  return [...namespaces]
}

export class RegistryStore {
  readonly #dir: string
  readonly #writable: boolean
  readonly #log: Log
  /** The text each file holds now, as far as this store knows; a write that would change nothing is not made. */
  readonly #held = new Map<string, string>()
  /** Files that are there and cannot be used by this build (a newer version wrote them, they are cut or damaged): the copy beside each is a courtesy, and writing the file would still replace what the person, or the version that wrote it, can use. */
  readonly #blocked = new Set<BlockedFile>()
  #whole = true
  /** Whether every item the last `load` left out was kept as the file has it and names a site: the rows of every other site were all read. */
  #wholeBesidesKept = true
  /** The rows of `installed.json` this build could not read, and where they stand among the ones it could. */
  #layout: InstalledLayout = NO_LAYOUT
  #unreadOrigins: ReadonlySet<string> = new Set()
  /** Whether a kept row names no site: it may be anyone's, so every site holds it. */
  #namesNoSite = false

  constructor (userData: string, options: RegistryStoreOptions) {
    this.#dir = join(userData, INTEGRATIONS_DIR)
    this.#writable = options.writable
    this.#log = options.log ?? ((message: string) => { console.warn(message) })
  }

  /** The files of this store that are there and cannot be used. While there is one, `save` writes nothing and throws. */
  get blockedFiles (): readonly BlockedFile[] {
    return [...this.#blocked]
  }

  /**
   * Whether the last `load` found every installed row: the file was absent, or it was read, held a list of rows and none was left out or kept
   * unread. When it is false the rows held are not the whole of what the person installed, so nothing may be concluded from a row that is missing.
   */
  get readWhole (): boolean {
    return this.#whole
  }

  /**
   * Whether the last `load` found every installed row of the site `origin`: the whole registry was read, or every item left out was kept as the file
   * has it and names a site, and `origin` is not one of them. A row kept for another site says nothing about this one; a row that names no site, or
   * an item that was left out and not kept, may be anyone's, so it is true for no site then.
   */
  readWholeFor (origin: string): boolean {
    return this.#whole || (this.#wholeBesidesKept && !this.#unreadOrigins.has(origin))
  }

  /** How many more rows `installed.json` may hold: it holds at most `MAX_ROWS` rows this build reads and writes. The rows it cannot read, which it keeps as they are, do not count. */
  roomForRows (): number {
    return Math.max(0, MAX_ROWS - this.#layout.order.length)
  }

  /** Whether `installed` is no more than the `MAX_ROWS` rows this build writes. */
  fits (installed: readonly IntegrationEntry[]): boolean {
    return installed.filter(isKept).length <= MAX_ROWS
  }

  /**
   * The sites that a row in `installed.json` this build could not read names. Such a row is kept and written back as the file had it, so the
   * site holds something here whatever the rows that were read say; it is empty when the last `load` found none. A row that names no site is not here:
   * it is every site's (`holdsUnreadable`).
   */
  get unreadOrigins (): ReadonlySet<string> {
    return this.#unreadOrigins
  }

  /**
   * Whether a row this build could not read may be the site `origin`'s: one names it, or one names no site and may be anyone's, or the whole list
   * cannot be used and may hold anything.
   */
  holdsUnreadable (origin: string): boolean {
    return this.#blocked.has(INSTALLED_FILE) || this.#namesNoSite || this.#unreadOrigins.has(origin)
  }

  /**
   * How the rows kept hold the site `origin`: by a row this build could not read, or one that names no site, or a list that cannot be used, or only by readable
   * rows past the cap; undefined when none does. It is `holdsUnreadable` with the reason.
   */
  holdForOrigin (origin: string): UnreadHold | undefined {
    if (!this.holdsUnreadable(origin)) return undefined
    if (this.#blocked.has(INSTALLED_FILE) || this.#namesNoSite) return 'unreadable'
    return this.#layout.unread.filter((row) => row.origins.includes(origin)).every((row) => row.past === true) ? 'past-cap' : 'unreadable'
  }

  /**
   * How the rows kept hold the id `id`, as the registry spells it: by a row this build could not read, or only by readable rows past the cap, which it
   * reads no further; undefined when none does.
   */
  holdFor (id: string): UnreadHold | undefined {
    const holders = this.#layout.unread.filter((row) => row.ids.includes(id))
    if (holders.length === 0) return undefined
    return holders.every((row) => row.past === true) ? 'past-cap' : 'unreadable'
  }

  /** The ids of the rows this build could not read, as the file wrote them and as the registry would spell them: an integration with one of these ids is in the browser already. */
  get unreadIds (): ReadonlySet<string> {
    return new Set(this.#layout.unread.flatMap((row) => row.ids))
  }

  /**
   * The principals the rows this build could not read name for the site `origin`, from their ids, and whether one of them names none although it
   * should (a widget, which runs as its site, needs none). A row that names no site counts for every site. With a row that names none, nothing may be
   * concluded about which principals of the site are not installed. With `named`, a row that names no site is left out: it stands for no site's integrations.
   */
  unreadPrincipalsOf (origin: string, named = false): { readonly principals: readonly string[], readonly unnamed: boolean } {
    // A list this build cannot use may name any integration of any site, so none can be told from the ones that are not installed.
    if (this.#blocked.has(INSTALLED_FILE)) return { principals: [], unnamed: true }
    const rows = this.#layout.unread.filter((row) => row.origins.includes(origin) || (!named && row.origins.length === 0))
    return { principals: [...new Set(rows.flatMap((row) => row.principals))], unnamed: rows.some((row) => row.unnamed) }
  }

  /** The sites rows of `installed.json` this build cannot read are kept for, by the origin the registry spells; a row that names two sites is counted for each. */
  keptSites (): readonly KeptSite[] {
    return keptSitesOf(asGrants(this.#layout.unread))
  }

  /** What each row that names the site `origin` names, one entry for each: the rows a set-aside for it takes. A row that names no site is none of them; with `null` they are the only ones. */
  keptNamingFor (origin: string | null): readonly KeptNaming[] {
    return this.#layout.unread.filter((kept) => namesSite(kept, origin)).map(({ origins, principals, unnamed }) => ({ origins, principals, unnamed }))
  }

  /** Whether something that is not kept for the site `besides` still holds `principal`: a row that names its site and not `besides`, a row that names no site, or a list this build cannot use. */
  heldBesides (besides: string | null, principal: string): boolean {
    return this.#blocked.has(INSTALLED_FILE) || (besides !== null && this.#namesNoSite) || heldBesidesIn(asGrants(this.#layout.unread), besides, principal)
  }

  /** Whether a row that a set-aside for the site `origin` leaves alone holds it too: one past the cap, one that names no site, or a list this build cannot use. */
  staysAfterSetAside (origin: string | null): boolean {
    return this.#blocked.has(INSTALLED_FILE) || this.#layout.unread.some((kept) => !namesSite(kept, origin) && (kept.origins.length === 0 || (origin !== null && kept.origins.includes(origin))))
  }

  /**
   * Sets aside the rows kept for the site `origin` (with `null`, the rows that name no site), on the person's say and by no other way: the file is copied to `installed.set-aside-<at>.json` beside it (forced to disk and read back),
   * `beforeWrite` runs, then the file is written from `installed` and the rows that stay. Throws `RegistryStoreError`, having changed nothing and left no copy, when the site has none,
   * in a private window, when a file cannot be used, when the copy fails, when `beforeWrite` throws and when the write fails. `undo` writes the bytes the file had back and takes the copy
   * away; when it cannot, it throws and the copy stays.
   */
  setAsideKept (origin: string | null, at: number, installed: readonly IntegrationEntry[], beforeWrite?: () => void): { readonly rows: number, readonly copy: string, readonly undo: () => void } {
    const going = this.#layout.unread.filter((kept) => namesSite(kept, origin))
    if (going.length === 0) throw new RegistryStoreError('no row this build cannot read is kept for that site')
    if (!this.#writable) throw new RegistryStoreError('a private window writes nothing')
    const [blocked] = this.#blocked
    if (blocked !== undefined) throw new RegistryStoreError(`${blocked} cannot be used and is not written over`)
    const path = join(this.#dir, INSTALLED_FILE)
    let copied: ReturnType<typeof copyRowsAside>
    try {
      copied = copyRowsAside(path, at)
    } catch (error) {
      throw new RegistryStoreError(`${INSTALLED_FILE} could not be copied, so nothing was set aside: ${String(error)}`)
    }
    const before = { layout: this.#layout, held: this.#held.get(INSTALLED_FILE) ?? '', whole: this.#whole }
    const keep = (layout: InstalledLayout, whole: boolean): void => {
      this.#layout = layout
      this.#whole = whole
      this.#unreadOrigins = new Set(layout.unread.flatMap((row) => row.origins))
      this.#namesNoSite = layout.unread.some((row) => row.origins.length === 0)
    }
    try {
      beforeWrite?.()
      const composed = composeInstalled(installed.filter(isKept), { ...this.#layout, unread: this.#layout.unread.filter((kept) => !going.includes(kept)) })
      this.#write(INSTALLED_FILE, composed.text)
      keep(composed.layout, this.#whole || (this.#wholeBesidesKept && composed.layout.unread.length === 0))
    } catch (error) {
      copied.remove()
      throw error instanceof RegistryStoreError ? error : new RegistryStoreError(`nothing was set aside: ${String(error)}`)
    }
    return {
      rows: going.length,
      copy: copied.copy,
      undo: () => {
        try {
          writeFileAtomic(path, copied.bytes)
        } catch (error) {
          throw new RegistryStoreError(`${INSTALLED_FILE} could not be put back as it was, and ${copied.copy} holds it: ${String(error)}`)
        }
        this.#held.set(INSTALLED_FILE, before.held)
        keep(before.layout, before.whole)
        copied.remove()
      }
    }
  }

  /**
   * Reads both files. A row of `installed.json` that does not hold is kept as the file has it, every object of it, and counted in the log; so are
   * the keys of a row it reads that this build does not know. A file that cannot be used as a whole is copied beside itself and read as empty, and
   * is never written over: `blockedFiles` names it, and `save` refuses until the next start.
   */
  load (): StoredRegistry {
    const builtIns = this.#read(BUILTINS_FILE)
    const installed = this.#read(INSTALLED_FILE)
    const choices = builtIns.kind === 'read' ? parseBuiltInChoices(builtIns.file.entries) : []
    const list = installed.kind === 'read' && Array.isArray(installed.file.entries) ? installed.file.entries as unknown[] : undefined
    const parsed = parseInstalledEntries(list)
    const unread = installed.kind === 'read' && list !== undefined ? keepUnread(list, installed.text, parsed.unread) : []
    const extras = installed.kind === 'read' && list !== undefined ? keepExtras(list, installed.text, parsed.entries, parsed.indexes) : { extras: NO_LAYOUT.extras, carried: NO_LAYOUT.carried, top: '' }
    this.#whole = installed.kind === 'absent' || (list !== undefined && parsed.dropped === 0)
    this.#wholeBesidesKept = installed.kind === 'absent' || (list !== undefined && parsed.dropped === unread.length && unread.every((row) => row.origins.length > 0))
    this.#layout = { unread, order: parsed.entries.map(rowKey), ...extras }
    this.#unreadOrigins = new Set(unread.flatMap((row) => row.origins))
    this.#namesNoSite = unread.some((row) => row.origins.length === 0)
    const unreadable = unread.length - parsed.past
    if (unreadable > 0) this.#log(`[integrations] ${String(unreadable)} installed rows this build cannot read are kept as the file has them`)
    if (parsed.past > 0) this.#log(`[integrations] ${String(parsed.past)} older installed rows are past the ${String(MAX_ROWS)} this build reads, and are kept as the file has them and do not act`)
    noteKeptRows(unreadable)
    noteRowsPastCap(parsed.past)
    if (parsed.dropped - unread.length > 0) this.#log(`[integrations] ${String(parsed.dropped - unread.length)} installed rows did not hold and were left out`)
    this.#held.set(BUILTINS_FILE, serializeBuiltInChoices(choices))
    this.#held.set(INSTALLED_FILE, composeInstalled(parsed.entries, this.#layout).text)
    return { choices, installed: parsed.entries, handBack: installed.kind === 'read' ? parseHandBack(installed.file.handBack) : [] }
  }

  /**
   * Writes the choices and the installed rows that survive a restart, each file only when it changed, the built-ins first:
   * a crash between the two leaves the order the built-ins hold right and at worst a row not installed, never a row
   * installed above built-ins that no longer remember their place. Throws `RegistryStoreError` and has written
   * nothing it did not finish; a private session writes nothing and does not throw. While a file cannot be used it throws before either file is written.
   */
  save (choices: readonly BuiltInChoice[], installed: readonly IntegrationEntry[]): void {
    if (!this.#writable) return
    const [blocked] = this.#blocked
    if (blocked !== undefined) throw new RegistryStoreError(`${blocked} cannot be used and is not written over`)
    this.#write(BUILTINS_FILE, serializeBuiltInChoices(choices))
    const composed = composeInstalled(installed.filter(isKept), this.#layout)
    this.#write(INSTALLED_FILE, composed.text)
    this.#layout = composed.layout
  }

  /**
   * Whether saving `to` would record anything that saving `from` does not: a built-in's place or switch, a row of a kept address. A row that survives
   * no restart (a loopback or plain-http address, an extension) records nothing, so a change that leaves both the same can be held in memory
   * while a file cannot be used.
   */
  records (from: Saved, to: Saved): boolean {
    return serializeBuiltInChoices(from.choices) !== serializeBuiltInChoices(to.choices) || composeInstalled(from.installed.filter(isKept), this.#layout).text !== composeInstalled(to.installed.filter(isKept), this.#layout).text
  }

  #read (name: BlockedFile): StoredFile {
    const read = readStoredFile(join(this.#dir, name), FILE_VERSION, this.#log, { list: 'entries' })
    if (read.kind === 'unreadable') this.#blocked.add(name)
    return read
  }

  #write (name: BlockedFile, text: string): void {
    if (this.#held.get(name) === text) return
    if (this.#blocked.has(name)) throw new RegistryStoreError(`${name} could not be read and is not written over`)
    try {
      mkdirSync(this.#dir, { recursive: true, mode: 0o700 })
      writeFileAtomic(join(this.#dir, name), text)
    } catch (error) {
      throw new RegistryStoreError(`${name} could not be written: ${String(error)}`)
    }
    this.#held.set(name, text)
  }
}
