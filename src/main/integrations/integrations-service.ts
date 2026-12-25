// The registry of this process: the rows (built-ins and installed integrations), the record of what the person accepted
// for each installed one, and the one place a change is checked, kept and announced. Published as `ctx.integrations`.
// Plain TypeScript over the stores. A private session starts from the copies it was given, holds every change in memory,
// and refuses the changes that would make it a different registry: installs, removals and the private-windows switch.
import { join } from 'node:path'
import type { IntegrationType } from '../../contracts/index.js'
import type { Principal } from '../../broker/policy/principal.js'
import { isBuiltIn } from '../../integrations/claim-order.js'
import type { IsOwn } from '../../integrations/claim-order.js'
import { add, removeIntegration, setPrivateWindows } from '../../integrations/registry-edit.js'
import type { NewBuiltIn, NewInstalled, RegistryEdit, RegistryRefusal, RegistryReplacement } from '../../integrations/registry-edit.js'
import { settleEngineFirst } from '../../integrations/engine-order.js'
import { findEntry, isEngineRow, providersFor } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { EMPTY_REVOCATIONS, indexRevocations } from '../../integrations/revocations.js'
import type { RevocationList, RevocationSubject } from '../../integrations/revocations.js'
import { leavesRevokedRowRunning, revocationReasonOf, turnOffRevoked } from '../../integrations/revoked-rows.js'
import { noteBlocked } from './blocked-lists.js'
import { createInStepRows, type InStepRows } from './in-step-rows.js'
import type { BlockedFile, BlockedItem } from './blocked-lists.js'
import type { BuiltInChoice, UnreadHold } from './entry-codec.js'
import { GrantStore } from './grant-store.js'
import type { SetAsideCopy } from './kept-grants.js'
import { keptMethods } from './kept-service.js'
import type { KeptSiteAll } from './kept-rows.js'
import { builtInAccountsKeptOut, carriedModes, choiceKey, choicesToKeep, privateView, repaired, withBuiltIns, withEarlierModes, withStops } from './registry-assembly.js'
import type { CarriedRow, EarlierMode } from './registry-assembly.js'
import { RegistryStore, isKept } from './registry-store.js'
import { NewListDesk } from './new-list-desk.js'
import { netWord } from './declared-sockets.js'
import type { NewListResult } from './new-list-desk.js'
import type { SetAsideFile } from './set-aside-list.js'
import { GRANTS_FILE, INTEGRATIONS_DIR } from './stored-file.js'
import type { Log } from './stored-file.js'
import { noteRefusedAdd } from './unread-problems.js'

/**
 * Why a change was not made. `private-session` is a change a private window does not make, `not-saved` one the disk refused, `full` one that would write more
 * rows than the file holds, `list-unreadable` one that a file this build cannot use would have to record (`blockedFiles`).
 */
export type ChangeRefusal = RegistryRefusal | 'private-session' | 'not-saved' | 'full' | 'list-unreadable'

export type ChangeResult =
  | { readonly ok: true, readonly entries: readonly IntegrationEntry[], readonly replaced?: IntegrationEntry | undefined }
  | { readonly ok: false, readonly reason: ChangeRefusal }

/**
 * What records this build cannot read hold of a site. `records` counts the rows of installed.json and the records of grants.json that a set-aside for the site takes, `rows` the rows among
 * them. `stays` says that something a set-aside leaves alone holds the site too: a row or a record past the cap, one that names no site, or a list this build cannot use. `bundle` says
 * whether a record says it runs from a bundle of the site's files.
 */
export interface KeptHold {
  readonly records: number
  readonly rows: number
  readonly stays: boolean
  readonly bundle: boolean
}

/**
 * What setting aside the records kept for a site frees, worked out before the file is written: the principals the records name that nothing else holds, the
 * sites a record that names no principal is set aside for (every integration principal of such a site that `stillHeld` does not hold is freed), and what
 * still holds a principal once the records are gone: an installed row, or a kept row or record that is not set aside with them.
 */
export interface Freed {
  readonly principals: readonly Principal[]
  readonly sites: readonly string[]
  /** Whether the records set aside name no site, and so held every integration of every site: each one something has recorded that `stillHeld` does not hold is freed. */
  readonly everySite: boolean
  readonly stillHeld: (principal: Principal) => boolean
}

/** What a caller does around the write of a set-aside: `freeing` before the file is written (it may throw, and then nothing is set aside), `freed` after, in the same turn. */
export interface SetAsideAround {
  readonly freeing?: (freed: Freed) => void
  readonly freed?: (freed: Freed) => void
}

/**
 * What a set-aside answers. `list-unreadable` is a file of the registry that cannot be used while a row is kept for the site, refused before anything was copied or taken back.
 * `half-set-aside` is the rows of installed.json set aside, with their copy, and records that could not be written and rows that could not be put back: the records are as they were.
 */
export type SetAsideResult =
  | { readonly ok: true, readonly records: number, readonly copy: string, readonly copies: readonly string[], readonly freed: Freed, readonly leftover?: string }
  | { readonly ok: false, readonly reason: 'private-session' | 'not-saved' | 'unknown-entry' | 'list-unreadable', readonly detail?: string }
  | { readonly ok: false, readonly reason: 'half-set-aside', readonly copy: string, readonly detail: string }

export type RegistryChange = (entries: readonly IntegrationEntry[]) => RegistryEdit | RegistryReplacement

/** What `change` would do with an edit, asked without making it: refused, or made with or without leaving a row different. */
export type ChangeOutlook = { readonly ok: true, readonly changes: boolean } | { readonly ok: false, readonly reason: ChangeRefusal }

export interface IntegrationsService {
  /** The rows that came with the browser: a built-in, or a row of a package the build carries. A key left without its active row goes back to one of them. */
  readonly own: IsOwn
  /** The rows a package keeps in step with another row, which the person does not switch (`in-step-rows.ts`). */
  readonly inStep: InStepRows
  /** Fixed for the life of the process. */
  readonly privateSession: boolean
  /**
   * Whether every installed row of the site `origin` and every grant record was read at the start: the whole files were, or the only items they left out were kept
   * as the files have them and name other sites. Nothing may be concluded from a row or a record that is missing when it is false. Fixed for the life of the process.
   */
  loadedWholeFor: (origin: string) => boolean
  /** How many more rows installed.json may hold: it reads and writes at most 1024, and the rows it keeps as they are (unreadable, or past the cap) do not count. A widget, and an update that adds a key, need a row and no record. */
  roomForRows: () => number
  /** How many more records grants.json may hold: at most 1024, the records it keeps as they are counting as the others do. An integration added needs a record for each, beside its rows. */
  roomForRecords: () => number
  /**
   * Whether a row of installed.json or a record of grants.json that this build could not read may be the site `origin`'s: one names it, or a row names no site and may be anyone's.
   * The site holds something here whatever `entries` and `grants` say.
   */
  holdsUnreadable: (origin: string) => boolean
  /** Whether a row or a grant record this build could not read is kept under `id`: an integration with that id is in the browser already, and a change that writes another is refused. */
  holdsUnreadableId: (id: string) => boolean
  /** Whether the site is held only by readable rows or records past the cap, none this build cannot read: the words of a Delete that spares for it, and of the files it will not move, tell the two apart. */
  holdsPastCapOrigin: (origin: string) => boolean
  /** Whether the id is held only by readable rows or records past the cap, which this build reads no further, and not by one it cannot read: the words of a refusal tell the two apart. */
  holdsPastCapId: (id: string) => boolean
  /** The principals the rows (a row that names no site is every site's) and grant records kept for the site `origin` name, and whether one of them names none although it should: then which principals of the site are not installed cannot be told. */
  unreadPrincipalsOf: (origin: string) => { readonly principals: readonly string[], readonly unnamed: boolean }
  /** `unreadPrincipalsOf` without the grant records and the rows of installed.json that name no site: those stand for no site's integrations, so a Delete of a site or Clear data leaves nothing alone for them. */
  namedUnreadPrincipalsOf: (origin: string) => { readonly principals: readonly string[], readonly unnamed: boolean }
  /** What records this build cannot read hold of the site `origin`; with `null`, what the ones that name no site hold, which no site's card counts. */
  keptHoldOf: (origin: string | null) => KeptHold
  /** The sites rows of installed.json and records of grants.json this build cannot read are kept for. */
  keptSites: () => readonly KeptSiteAll[]
  /**
   * Sets aside the rows of installed.json and the records of grants.json kept for the site `origin`, on the person's say: each file is copied first and written without them,
   * the listeners hear of it, and the site holds nothing here any more that they held. `around` is how the caller forgets what they held (the grants, the Account use and the
   * on-the-fly choice of each principal freed), as a removal does. Refused in a private session, which writes nothing. When one file cannot be written, the other is as it was.
   */
  setAsideKept: (origin: string | null, around?: SetAsideAround) => SetAsideResult
  /** The copies of installed.json and of grants.json that earlier set-asides kept, the newest first. */
  setAsideCopies: () => readonly SetAsideCopy[]
  /** Whether setting aside what is kept for the site of the id `<origin>#<declarationId>` frees it: a row or a record that names the site holds it, and nothing the set-aside leaves does: not an installed row, another kept row or record, nor one that names no site. */
  keptHoldsAlone: (id: string) => boolean
  /** What the person accepted for each installed integration. In a private session it changes in memory only. */
  readonly grants: GrantStore
  /**
   * The files of the registry that are there and this build cannot use as a whole, left as they are for the run: while one is listed no change is made that it
   * would have to record (an install, a removal, a built-in's place or switch), and a change that records nothing (a row of an address that is not kept) is held in
   * memory only. Fixed for the life of the process, also once a file was set aside: the new list is used from the next start.
   */
  blockedFiles: () => readonly BlockedFile[]
  /** The files this run cannot use as a whole, a private session's too: it makes no change, so `blockedFiles` lists none there, but it reads the same files, and what a file it cannot read would have said is lost to it as to the profile. */
  unusableFiles: () => readonly BlockedFile[]
  /** Notes the blocked state for a report and returns the id of the note; undefined when nothing is blocked or diagnostics made no note. */
  noteBlocked: () => string | undefined
  /** What the Health view shows for each blocked file: its words, and the name it was moved to once it was. */
  blockedItems: () => readonly BlockedItem[]
  /** Where a blocked file is, absolute (under its new name once it was set aside): for the control that shows the file. Undefined for a file that is not blocked. */
  blockedPath: (file: BlockedFile) => string | undefined
  /** The first press of "Start with a new list": false when the file is not blocked, or there is nothing to confirm because Orivon has no copy of it to keep. */
  armNewList: (file: BlockedFile, at: number) => boolean
  /** Cancel after the first press. */
  cancelNewList: () => void
  /** The second press: sets a blocked file aside (`set-aside-list.ts`) so the next start begins a new one; nothing in this run changes. A press no first press preceded moves nothing. */
  startNewList: (file: BlockedFile, at: number) => NewListResult | { readonly ok: false, readonly reason: 'not-blocked', readonly detail: string }
  /** The files set aside in the profile folder, by this run or an earlier start, each with its copy: they stay there and are listed, so the person can name one back. */
  setAsideFiles: () => readonly SetAsideFile[]
  /** Where the set-aside file named is, absolute; undefined for a name the profile folder does not hold as one. */
  setAsidePath: (name: string) => string | undefined
  /** Why `edit` would be refused, without making it and without asking anything; undefined when `change` would make it. For a question that must not be asked for a change that cannot be made. */
  wouldRefuse: (edit: RegistryChange) => ChangeRefusal | undefined
  /**
   * What `edit` would do to the rows the registry keeps, which `change` edits: `entries` reads a row that waits for its publisher as off, so an edit judged against `entries`
   * can differ from it and still be the identity on the rows. An edit that leaves them as they are is not announced when made.
   */
  wouldChange: (edit: RegistryChange) => ChangeOutlook
  /** The rows as everything else reads them: a row of an integration that waits for the person to accept its publisher is off whatever state the person left it in, and is back in that state once they accept. */
  entries: () => readonly IntegrationEntry[]
  /** The rows a call of this type and key walks, in the person's order. */
  providersFor: (type: IntegrationType, key: string) => IntegrationEntry[]
  /** In a private session, the Account rows it leaves out because the person did not allow them in private windows, built in or installed; none elsewhere. */
  leftOutAccounts: () => readonly IntegrationEntry[]
  /** Called after every change to the rows. Returns the removal. */
  onChange: (listener: () => void) => () => void
  /** Describes the built-ins this build ships. Safe to call again: a row that is there keeps the person's choices. */
  seedBuiltIns: (builtIns: readonly NewBuiltIn[]) => void
  /** Takes away the rows of built-ins the build no longer describes, with the choices the person kept for them: the rows of a connection the person removed. A row of the registry's other built-ins is never named here. */
  retireBuiltIns: (ids: readonly string[]) => void
  /**
   * Gives the mode the person kept for an earlier build's built-in row to the row that took over from it, once: the choice is forgotten as it is given, so a later call and a
   * later start find nothing to carry. Returns how many rows took a mode; none in a private session, and none for a row not in the registry yet: its choice waits, and is given
   * by the `install` that brings the row.
   */
  carryModes: (carries: readonly CarriedRow[]) => number
  /**
   * Keeps each of `kept` as what the person chose for the earlier row its `carry` says the row `carry.to` took over from, for a row that is not in the registry yet: the row takes the mode as
   * it arrives (`install`), or at a later start (`carryModes`), so no reader of the order sees the mode its declaration gives. A choice already kept for that earlier row is replaced. Answers
   * whether the registry holds them now; in a private session nothing is kept.
   */
  keepEarlierModes: (kept: readonly EarlierMode[]) => boolean
  /** Any change that moves, switches or defaults rows. It never removes a built-in, and in a private session it adds and removes no row. */
  change: (edit: RegistryChange) => ChangeResult
  /** Refused in a private session. */
  install: (input: NewInstalled) => ChangeResult
  /** Removes every row of an installed integration and its record. Refused for a built-in, and in a private session. */
  uninstall: (id: string) => ChangeResult
  /** The person's answer to 'Allow in private windows'. Refused in a private session. */
  setPrivateWindows: (id: string, allowed: boolean) => ChangeResult
  /** The revocation list in force now. */
  revocations: () => RevocationList
  /** Whether the row's host is given the browser's sockets now (`netWord`): `net` while its declaration declares a socket kind, else `none`. */
  reachOf: (entry: IntegrationEntry) => string
  /** Why Orivon turned this row off, or undefined when the list does not name its integration. A built-in is never named. */
  revocationOf: (entry: IntegrationEntry) => string | undefined
  /** Why Orivon has turned off what `subject` names, or undefined. */
  revocationFor: (subject: RevocationSubject) => string | undefined
  /**
   * Takes `list` when it was issued after the one in force: every row it names is turned off, kept, and announced, and a row
   * it names stays off whatever asks to turn it on. Returns whether the list was taken. In a private session the rows change in memory only.
   */
  setRevocations: (list: RevocationList) => boolean
}

export interface IntegrationsOptions {
  /** The profile folder (a private session's own). */
  readonly userData: string
  readonly privateSession: boolean
  /** The list in force when the service starts: the newest of the build's and the profile's. Without one, none is. */
  readonly revocations?: RevocationList
  /** `IntegrationsService.own`; without it, the built-ins alone. */
  readonly own?: IsOwn
  readonly log?: Log
}

const refused = (reason: ChangeRefusal): ChangeResult => ({ ok: false, reason })

/** A refusal of an add: noted for the report as well as returned. */
function notedRefusal (reason: ChangeRefusal, code: string): ChangeResult {
  noteRefusedAdd(code)
  return refused(reason)
}

/** Whether two lists hold the same rows, field for field. */
const sameEntries = (a: readonly IntegrationEntry[], b: readonly IntegrationEntry[]): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

/** Whether a change left the same rows, each with the same answer to the private-windows switch. */
function sameRows (before: readonly IntegrationEntry[], after: readonly IntegrationEntry[]): boolean {
  return before.length === after.length && before.every((entry) => findEntry(after, entry)?.privateWindows === entry.privateWindows)
}

export function createIntegrationsService (options: IntegrationsOptions): IntegrationsService {
  const log: Log = options.log ?? ((message: string) => { console.warn(message) })
  const privateSession = options.privateSession
  const own = options.own ?? isBuiltIn
  const store = new RegistryStore(options.userData, { writable: !privateSession, log })
  const grants = new GrantStore(options.userData, { writable: !privateSession, log })
  const stored = store.load()
  // An id or a site the files hold without acting on it: by an item this build cannot read in either, or only by readable ones past the cap.
  const strongest = (held: ReadonlyArray<UnreadHold | undefined>): UnreadHold | undefined => held.includes('unreadable') ? 'unreadable' : held.includes('past-cap') ? 'past-cap' : undefined
  const holdFor = (id: string): UnreadHold | undefined => strongest([store.holdFor(id), grants.holdFor(id)])
  const holdsId = (id: string): boolean => holdFor(id) !== undefined
  const unusableFiles = (): readonly BlockedFile[] => {
    const files: BlockedFile[] = [...store.blockedFiles]
    if (grants.blocked) files.push(GRANTS_FILE)
    return files
  }
  const blockedFiles = (): readonly BlockedFile[] => privateSession ? [] : unusableFiles()
  const noted = (): string | undefined => noteBlocked(blockedFiles())
  /** What the page may do about a blocked file: the two presses of a new list, and what was set aside. */
  const desk = new NewListDesk(options.userData)
  if (blockedFiles().length > 0) {
    log(`[integrations] ${blockedFiles().join(', ')} cannot be used, so nothing is written over it and no integration is changed in this run`)
    noted()
  }
  const asMap = (choices: readonly BuiltInChoice[]): ReadonlyMap<string, BuiltInChoice> => new Map(choices.map((choice) => [choiceKey(choice), choice]))
  let remembered = asMap(stored.choices)
  let revoked = indexRevocations(options.revocations ?? EMPTY_REVOCATIONS)
  let rows: readonly IntegrationEntry[] = repaired(stored.installed, { closeLists: false })
  if (privateSession) rows = privateView(rows, stored.handBack, own)
  /** The built-in Accounts a private session was given and did not run, by id: each seeding adds the ones it described, and a later one that describes others keeps them. */
  const leftOutBuiltIns = new Map<string, IntegrationEntry>()
  rows = turnOffRevoked(rows, revoked, own)
  const listeners = new Set<() => void>()
  const inStep = createInStepRows()
  let seen: { readonly rows: readonly IntegrationEntry[], readonly stops: ReadonlySet<Principal>, readonly view: readonly IntegrationEntry[] } | undefined
  const visible = (): readonly IntegrationEntry[] => {
    const stops = grants.stopped()
    if (seen?.rows !== rows || seen.stops !== stops) seen = { rows, stops, view: withStops(rows, stops) }
    return seen.view
  }

  /** What `carryModes` was given, kept for the rows of a packet that comes to the registry later in the run. */
  let awaitedCarries: readonly CarriedRow[] = []
  const announce = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (error) {
        log(`[integrations] a listener failed: ${String(error)}`)
      }
    }
  }

  /**
   * Why `edit` may not be made, looking at what the registry may never do and at the files it would have to write; undefined when it may. A refusal
   * a row this build cannot read, or the rows it keeps, is the cause of carries the code its report note is made under.
   */
  const refusalOf = (edit: RegistryEdit | RegistryReplacement): { readonly reason: ChangeRefusal, readonly code?: string } | undefined => {
    const unusable = !privateSession && store.blockedFiles.length > 0
    // Before the edit is looked at: a row the registry does not hold may be one the file holds.
    if (unusable && !edit.ok) return { reason: 'list-unreadable' }
    if (!edit.ok) return { reason: edit.reason }
    const next = edit.entries
    // The engine row of a group goes with the group's last integration; no other built-in is ever removed.
    if (rows.some((entry) => entry.builtIn && !isEngineRow(entry) && findEntry(next, entry) === undefined)) return { reason: 'built-in' }
    if (leavesRevokedRowRunning(next, revoked)) return { reason: 'not-switchable' }
    if (privateSession && !sameRows(rows, next)) return { reason: 'private-session' }
    const heldBack = next.find((entry) => !entry.builtIn && !rows.some((row) => row.id === entry.id) && holdsId(entry.id))
    if (heldBack !== undefined) return { reason: 'duplicate', code: holdFor(heldBack.id) === 'past-cap' ? 'entry-past-cap' : 'unreadable-entry' }
    if (!privateSession && next.filter(isKept).length > rows.filter(isKept).length && !store.fits(next)) return { reason: 'full', code: 'too-many-rows' }
    // A change that records nothing (a row of a loopback address, an extension) is held in memory as it always is.
    if (unusable && store.records({ choices: choicesToKeep(rows, remembered), installed: rows }, { choices: choicesToKeep(next, remembered), installed: next })) return { reason: 'list-unreadable' }
    return undefined
  }

  /** Checks `edit` against what the registry may never do, keeps it, and tells the listeners. */
  const apply = (edit: RegistryEdit | RegistryReplacement): ChangeResult => {
    const why = refusalOf(edit)
    if (why !== undefined) {
      if (why.reason === 'list-unreadable') noted()
      return why.code === undefined ? refused(why.reason) : notedRefusal(why.reason, why.code)
    }
    if (!edit.ok) return refused(edit.reason)
    const next = edit.entries
    // While a file cannot be used the change records nothing (`refusalOf` said so): it is held in memory and no file is written.
    if (!privateSession && store.blockedFiles.length === 0) {
      const choices = choicesToKeep(next, remembered)
      try {
        store.save(choices, next)
      } catch (error) {
        log(`[integrations] a change was not kept: ${String(error)}`)
        return refused('not-saved')
      }
      remembered = asMap(choices)
    }
    // The listeners hear of a change to the rows: an edit that leaves them as they were is no change, and one of them may be the edit that put them there.
    if (!sameEntries(next, rows)) {
      rows = next
      announce()
    }
    return 'replaced' in edit ? { ok: true, entries: next, replaced: edit.replaced } : { ok: true, entries: next }
  }

  /** Keeps `found`, and forgets the choices it gave away; the registry's answer, with nothing changed when it refuses. */
  const applyCarried = (found: ReturnType<typeof carriedModes>): ChangeResult => {
    const before = remembered
    remembered = found.remembered
    const result = apply({ ok: true, entries: found.rows })
    if (!result.ok) remembered = before
    return result
  }

  const reachOf = (entry: IntegrationEntry): string => entry.principal === undefined ? 'none' : netWord({ entries: visible }, entry.principal)
  // A record that gains or loses its stop changes what the rows read as, so whoever listens to the rows hears of it.
  let stoppedNow = [...grants.stopped()].sort().join('\n')
  grants.onChange(() => {
    const now = [...grants.stopped()].sort().join('\n')
    if (now === stoppedNow) return
    stoppedNow = now
    announce()
  })

  const unreadPrincipals = (origin: string, named: boolean): { readonly principals: readonly string[], readonly unnamed: boolean } => {
    const rows = store.unreadPrincipalsOf(origin, named)
    const records = grants.unreadPrincipalsOf(origin, named)
    return { principals: [...rows.principals, ...records.principals], unnamed: rows.unnamed || records.unnamed }
  }

  return {
    own,
    inStep,
    privateSession,
    loadedWholeFor: (origin) => store.readWholeFor(origin) && grants.readWholeFor(origin),
    roomForRows: () => store.roomForRows(),
    roomForRecords: () => grants.roomForRecords(),
    holdsUnreadable: (origin) => store.holdsUnreadable(origin) || grants.holdsUnreadable(origin),
    holdsUnreadableId: holdsId,
    holdsPastCapId: (id) => holdFor(id) === 'past-cap',
    holdsPastCapOrigin: (origin) => strongest([store.holdForOrigin(origin), grants.holdForOrigin(origin)]) === 'past-cap',
    unreadPrincipalsOf: (origin) => unreadPrincipals(origin, false),
    namedUnreadPrincipalsOf: (origin) => unreadPrincipals(origin, true),
    ...keptMethods({ folder: join(options.userData, INTEGRATIONS_DIR), privateSession, grants, store, entries: visible, rows: () => rows, announce, log }),
    grants,
    blockedFiles,
    unusableFiles,
    noteBlocked: noted,
    blockedItems: () => blockedFiles().map((file) => desk.item(file)),
    blockedPath: (file) => blockedFiles().includes(file) ? desk.pathOf(file) : undefined,
    armNewList: (file, at) => blockedFiles().includes(file) && desk.arm(file, at),
    cancelNewList: () => { desk.disarm() },
    startNewList: (file, at) => blockedFiles().includes(file) ? desk.start(file, at) : { ok: false, reason: 'not-blocked', detail: `${file} can be used, so it is not moved.` },
    setAsideFiles: () => desk.asideFiles(),
    setAsidePath: (name) => desk.asidePath(name),
    wouldRefuse: (edit) => {
      const why = refusalOf(edit(rows))
      if (why?.reason === 'list-unreadable') noted()
      return why?.reason
    },
    wouldChange: (edit) => {
      const made = edit(rows)
      const why = refusalOf(made)
      if (why?.reason === 'list-unreadable') noted()
      if (why !== undefined) return { ok: false, reason: why.reason }
      return { ok: true, changes: made.ok && !sameEntries(made.entries, rows) }
    },
    entries: visible,
    providersFor: (type, key) => providersFor(visible(), type, key),
    leftOutAccounts: () => [...leftOutBuiltIns.values(), ...(stored.leftOut ?? [])],
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    seedBuiltIns: (builtIns) => {
      const seeded = settleEngineFirst(withBuiltIns(rows, builtIns, remembered, log))
      const next = privateSession ? privateView(seeded, stored.handBack, own) : seeded
      if (privateSession) for (const entry of builtInAccountsKeptOut(seeded)) leftOutBuiltIns.set(entry.id, entry)
      if (sameEntries(next, rows)) return
      rows = next
      announce()
    },
    retireBuiltIns: (ids) => {
      const gone = new Set(ids)
      remembered = asMap([...remembered.values()].filter((choice) => !gone.has(choice.id)))
      const next = repaired(rows.filter((entry) => !(entry.builtIn && gone.has(entry.id))))
      if (next.length === rows.length) return
      if (!privateSession) {
        try {
          store.save(choicesToKeep(next, remembered), next)
        } catch (error) {
          log(`[integrations] a retired row was not removed from the file: ${String(error)}`)
        }
      }
      rows = next
      announce()
    },
    carryModes: (carries) => {
      if (privateSession) return 0
      awaitedCarries = carries
      const found = carriedModes(rows, remembered, carries)
      if (found.carried === 0) return 0
      return applyCarried(found).ok ? found.carried : 0
    },
    keepEarlierModes: (kept) => {
      if (privateSession) return false
      const before = { remembered, awaitedCarries }
      remembered = withEarlierModes(remembered, kept)
      awaitedCarries = [...awaitedCarries.filter((carry) => !kept.some((each) => each.carry.from === carry.from)), ...kept.map((each) => each.carry)]
      const result = apply({ ok: true, entries: rows })
      if (!result.ok) ({ remembered, awaitedCarries } = before)
      return result.ok
    },
    change: (edit) => apply(edit(rows)),
    install: (input) => {
      if (privateSession) return refused('private-session')
      const added = add(rows, input)
      // A row of a packet still being added after the start takes the mode the person kept for the earlier row as it arrives, so it is never seen with the packet's own.
      const found = added.ok && awaitedCarries.length > 0 ? carriedModes(added.entries, remembered, awaitedCarries) : undefined
      return found === undefined || found.carried === 0 ? apply(added) : applyCarried(found)
    },
    uninstall: (id) => {
      if (privateSession) return refused('private-session')
      // The records of the integration go with its rows: a file of records that cannot be written leaves them for a reinstall to inherit.
      if (grants.blocked) { noted(); return refused('list-unreadable') }
      const principals = new Set(rows.filter((entry) => entry.id === id).map((entry) => entry.principal))
      const result = apply(removeIntegration(rows, id, own))
      if (!result.ok) return result
      for (const principal of principals) {
        if (principal === undefined) continue
        try {
          grants.delete(principal)
        } catch (error) {
          log(`[integrations] the record of ${principal} could not be removed: ${String(error)}`)
        }
      }
      return result
    },
    setPrivateWindows: (id, allowed) => privateSession ? refused('private-session') : apply(setPrivateWindows(rows, id, allowed)),
    revocations: () => revoked.list,
    reachOf,
    revocationOf: (entry) => revocationReasonOf(revoked, entry),
    revocationFor: (subject) => revoked.reasonFor(subject),
    setRevocations: (list) => {
      if (list.issued <= revoked.list.issued) return false
      revoked = indexRevocations(list)
      const next = turnOffRevoked(rows, revoked, own)
      if (next !== rows) {
        // A row stays off in memory even when the disk refuses: the next start turns it off again from the list.
        if (!privateSession) {
          try {
            store.save(choicesToKeep(next, remembered), next)
          } catch (error) {
            log(`[integrations] a row turned off by Orivon was not kept: ${String(error)}`)
          }
        }
        rows = next
      }
      announce()
      return true
    }
  }
}
