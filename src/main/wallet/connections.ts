// How each caller came to be connected to a wallet code, and the one thing the grant itself cannot say: that the person took a
// group of it back. A grant taken back leaves no trace in the ledger (`src/broker/grants/code-grant-ledger.ts`), so without a mark a
// site that rates Level 4 would connect again at its next `orivon.use` and the switch would do nothing. The mark names the groups
// taken back and lasts, for each, until the person switches it on or allows it on the site in an answer that remembers it, or
// Delete or Clear data forgets the caller. An answer for this time only, or one that leaves the group off, ends nothing.
//
// Only {principal, code, connectedAt, how, switchedOff} is kept here. Which group, list and account the caller was given is the
// triage's per-caller choice (`triage-store.ts`), and whether it is connected is the broker's grants: a second copy of either
// could only drift. Kept in `<userData>/wallet/connections.json`, written whole and atomically, and in memory alone when no folder
// is given (a private session) and for a page whose grants are not written to disk either (this computer, plain `http`).
//
// A mark the person made is never undone by what this build cannot read. An item it cannot read stays in the file as written through every
// save and never acts, and a mark made for the caller it names is written beside it: a build that can read it then finds two records of the
// caller and code, reads one and keeps the other as a repeat, and the marks of the site stay unknown. The sites such an item may name (every
// site, when it names none that can be told), a site whose record carries a key this build does not know, and every site when the file has a
// member it does not know, have marks that are not known, and `marksUnknown` says so. A file that is not one it reads at all is copied aside,
// left as it is and not written over; a switch-off is then held for the run only. Nothing leaves the file but on the person's say (`setAside`), after a copy of the whole file that is on disk.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileBehind } from '../../broker/adapters/write-behind.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { isGroupId, parseStandardCode } from '../../broker/policy/standard-code.js'
import { MAX_CHOICES, forgetSite, isChoicePrincipal } from '../../wallet/address-groups.js'
import type { TriageState } from '../../wallet/address-groups.js'
import { NO_KEPT, composeKept, scanKept, writtenList } from '../integrations/kept-list.js'
import type { KeptLayout } from '../integrations/kept-list.js'
import { MAX_FILE_BYTES, readStoredFile } from '../integrations/stored-file.js'
import { unknownMembers } from '../integrations/unread-rows.js'
import { copiesBeside, setAsideCopy } from './connections-copies.js'
import { createConnectionsOwed } from './connections-owed.js'
import type { Forget } from './connections-owed.js'
import { CONNECTIONS_BLOCKED_WORDS, CONNECTIONS_FULL_WORDS, CONNECTIONS_OWED_DROPPED_WORDS, CONNECTIONS_OWED_UNPAID_WORDS, CONNECTIONS_OWED_WORDS, CONNECTIONS_UNSAVED_WORDS, ConnectionsNotRead, ConnectionsOwed, FULL_PAGE_WORDS, UNSAVED_PAGE_WORDS, connectionsKeptWords, wholeFileWords } from './connections-words.js'
import type { SetAsideResult, UnreadItem, UnreadReading } from './connections-words.js'
import { MAX_MARKED_GROUPS, keyOf, mayBe, namedBy, noteOf, principalOfKey, shape, unreadOf, withReadableMarks } from './connections-shape.js'
import type { ConnectionHow, ConnectionRecord, KeptNote, Named } from './connections-shape.js'
import { isLocalPrincipal } from './triage-store.js'
import type { TriageStore } from './triage-store.js'

export { CONNECTIONS_BLOCKED_WORDS, ConnectionsNotRead, ConnectionsOwed, connectionsKeptWords }
export type { ConnectionHow, ConnectionRecord, SetAsideResult, UnreadItem, UnreadReading }
export const CONNECTIONS_FILE = 'connections.json'
/** The folder the wallet keeps its files in: the connections, the address groups and the keystore. */
export const walletDirOf = (userData: string): string => join(userData, 'wallet')
const FILE_VERSION = 1
const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'records'])

export interface ConnectionsOptions {
  /** `<userData>/wallet`. Left out, nothing is read or written. */
  readonly dir?: string
  readonly triage: Pick<TriageStore, 'state' | 'edit'>
  readonly now?: () => number
  readonly log?: (message: string) => void
  /** Told when the file is left as it is, or holds records this build cannot read, and again each time a Delete is refused for the first. */
  readonly noteProblem?: (problem: ConnectionsProblem) => void
  /** The most bytes the file is written with. Left out, the most a start reads, since a larger file would be left as it is at the next start. */
  readonly maxFileBytes?: number
}

/** A problem the store notes for a report: fixed words that name no path, a code, and what else is known, which reaches the log only. */
export interface ConnectionsProblem {
  readonly summary: string
  readonly code: string
  readonly detail: string
}

export interface Connections {
  get: (principal: string, code: string) => ConnectionRecord | undefined
  list: () => readonly ConnectionRecord[]
  /** The caller was connected to each of `codes`: by the person's answer, or by the rule. Earlier switch-offs stay. */
  connected: (principal: string, codes: readonly string[], how: ConnectionHow) => void
  /** The person took `group` of `code` back from the caller. */
  switchOff: (principal: string, code: string, group: string) => void
  /** The person put `group` of `code` back on for the caller. */
  switchOn: (principal: string, code: string, group: string) => void
  /** Whether `group` of `code` is taken back from the caller. */
  isSwitchedOff: (principal: string, code: string, group: string) => boolean
  /** Whether what the person switched off for `principal` is not known: the file was not read, it has a member this build does not know, or an item it holds that this build cannot use, or a record with a key it does not know, may name `principal`. `isSwitchedOff` can then say false for what is switched off, which is not an answer. */
  marksUnknown: (principal: string) => boolean
  /** What the file holds that this build does not use, or that could not be written, or undefined when there is none. */
  unread: () => UnreadReading | undefined
  /**
   * The person's say that what `unread` shows is to go. Copies the whole file beside itself first (`copyBeside`), as `connections.set-aside-<time>.json`, and makes sure the copy is on disk and
   * is the file; only then it writes the file without the kept items, the keys it does not know and the members it does not know, with the switch-offs the kept items held that
   * this build can read, except a group the person switched on since the start. A file that is not read as a whole is replaced by one that holds what was switched off since the start. Changes nothing when the copy or the write fails.
   */
  setAside: () => SetAsideResult
  /** The copies of the file kept beside it, by name: the ones made when the file was found not to be one this build reads, then the ones `setAside` made, each kind by the number or time in its names. At most the last ten of each kind. */
  copies: () => readonly string[]
  /**
   * Delete for one site: its records, its marks and its per-site address choices, and those of the integrations it brought, except the principals in `keeping` (integrations
   * that stay in the browser). Throws when the choices could not be forgotten. When the file was not read it writes the forget down, forgets the address choices and what this run holds,
   * and throws ConnectionsOwed: the file's part is made at the first start that reads it. When it could not be written down either it forgets nothing and throws ConnectionsNotRead.
   */
  forget: (origin: string, keeping?: readonly string[]) => void
  /** Delete for integrations that were removed from the browser: their records, marks and address choices. The site's own and every other integration's stay. Throws as `forget` does. */
  forgetPrincipals: (principals: readonly string[]) => void
  /** Clear data's "Site settings and permissions": the records, marks and address choices of every site. An integration's stay. Throws as `forget` does. */
  forgetAllSites: () => void
  onChange: (listener: () => void) => () => void
}

/** What a file held, and, when it is a file that could not be used, why nothing is written over it. */
interface Loaded {
  readonly records: ConnectionRecord[]
  readonly layout: KeptLayout
  /** There was no file, so the store starts empty and the forgets written down wait for a file that can be read. */
  readonly absent?: boolean
  readonly blocked?: string
  /** For a file that is blocked: whether a copy of it was made beside it. */
  readonly copied?: boolean
}

function load (dir: string, log: (message: string) => void): Loaded {
  const read = readStoredFile(join(dir, CONNECTIONS_FILE), FILE_VERSION, log, { list: 'records' })
  if (read.kind === 'absent') return { records: [], layout: NO_KEPT, absent: true }
  if (read.kind === 'unreadable') {
    const blocked = read.kept
      ? 'the site connections file is not one this version reads; a copy of it was kept beside it'
      : 'the site connections file could not be read, or is not one this version reads and no copy of it could be made'
    log(`[wallet] ${blocked}`)
    return { records: [], layout: NO_KEPT, blocked, copied: read.kept }
  }
  const scanned = scanKept(shape, writtenList(read.file['records'] as unknown[], read.text, 'records'), unknownMembers(undefined, read.text, FILE_KEYS))
  return { records: scanned.records, layout: scanned.layout }
}

const sameCaller = (record: ConnectionRecord, principal: string, code: string): boolean => record.principal === principal && record.code === code

/** The principals of an origin's own integrations, which Delete takes with the site. */
const integrationPrefix = (origin: string): string => `integration:${origin}#`

const belongsToOrigin = (principal: string, origin: string): boolean => principal === origin || principal.startsWith(integrationPrefix(origin))

const isSitePrincipal = (principal: string): boolean => parsePrincipal(principal)?.kind === 'site'

/** The state without the per-site choices `drop` names. Groups and counters stay: what was handed out stays used. */
function withoutChoices (state: TriageState, drop: (principal: string) => boolean): TriageState {
  return [...new Set(state.choices.map((choice) => choice.principal))].filter(drop).reduce(forgetSite, state)
}

/** What a Delete or Clear data forgets: the principals of the records it can read, and who a kept record names. */
interface Forgetting {
  readonly principal: (principal: string) => boolean
  readonly named: (named: Named) => boolean
}

function forgetting (what: Forget): Forgetting {
  if (what.kind === 'every-site') return { principal: isSitePrincipal, named: (named) => named.kind === 'site' }
  if (what.kind === 'principals') return { principal: (principal) => what.principals.includes(principal), named: (named) => named.principal !== undefined && what.principals.includes(named.principal) }
  const { origin, keeping } = what
  const staysInside = (named: Named): boolean => named.kind === 'integration' && (named.principal === undefined ? keeping.some((kept) => kept.startsWith(integrationPrefix(origin))) : keeping.includes(named.principal))
  return {
    principal: (principal) => belongsToOrigin(principal, origin) && !keeping.includes(principal),
    named: (named) => (named.kind === 'site' || named.kind === 'integration') && named.key === origin && !staysInside(named)
  }
}

export function createConnections (options: ConnectionsOptions): Connections {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const now = options.now ?? Date.now
  const { dir, triage } = options
  const maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES
  const loaded: Loaded = dir === undefined ? { records: [], layout: NO_KEPT } : load(dir, log)
  /** The forgets the file being left as it is kept from being made, written down for the first start that reads it. */
  const owed = dir === undefined ? undefined : createConnectionsOwed(join(dir, CONNECTIONS_FILE), log)
  /** Why the file is left as it is, until the person sets it aside. */
  let blocked = loaded.blocked
  let records: ConnectionRecord[] = loaded.records
  /** Where the items of the file that are not records stand among the ones that are, and the members of the file this build does not know. */
  let layout: KeptLayout = loaded.layout
  let noted: { readonly of: KeptLayout, readonly notes: readonly KeptNote[] } | undefined
  let carriedNoted: { readonly of: KeptLayout, readonly names: readonly (Named | undefined)[] } | undefined
  const listeners = new Set<() => void>()
  let told = false
  /** Why the last change could not be written, until a write succeeds. */
  let unsaved: string | undefined
  /** Whether a switch-off could not be remembered in this run, because the file holds the most it can. */
  let notRemembered = false
  /** The groups the person switched on since the file was read, by `keyOf`: a set-aside must not give back a mark a kept item held before. */
  const switchedOn = new Map<string, Set<string>>()

  /** What each item kept says, in the order `layout.kept` has them. */
  function notes (): readonly KeptNote[] {
    if (noted?.of !== layout) noted = { of: layout, notes: layout.kept.map(noteOf) }
    return noted.notes
  }

  /** Whom the records with a key this build does not know name: that key may hold a switch-off. undefined stands for one that names no caller that can be told. */
  function carriedNames (): readonly (Named | undefined)[] {
    if (carriedNoted?.of !== layout) carriedNoted = { of: layout, names: [...layout.carried.keys()].map((key) => namedBy(principalOfKey(key))) }
    return carriedNoted.names
  }

  function note (): void {
    if (blocked === undefined) return
    options.noteProblem?.({ summary: CONNECTIONS_BLOCKED_WORDS, code: 'connections-blocked', detail: blocked })
  }
  note()
  if (blocked === undefined) {
    const reading = unreadOf(layout, notes(), carriedNames())
    if (reading !== undefined) {
      const unreadable = notes().filter((each) => !each.readable).length
      options.noteProblem?.({ summary: connectionsKeptWords(reading.count, reading.everySite), code: 'connections-kept', detail: `${String(reading.count)} kept as written: ${String(unreadable)} records cannot be read, ${String(layout.kept.length - unreadable)} repeat a caller and code or lie past the most held, ${String(layout.carried.size)} have a key this build does not know, ${layout.top === '' ? 'no' : 'a'} member of the file is not known` })
    }
  }

  /** Writes the forget of a Delete or Clear data down, as of now, for the first start that reads the file. Throws, before anything is forgotten, when it could not be: it is then reported and never counted as done. */
  function oweForget (what: Forget, why: string): void {
    if (owed?.owe(what, now()) === true) {
      log('[wallet] a Delete or Clear data of wallet connections is written down, to be made at the first start that reads the file')
      options.noteProblem?.({ summary: CONNECTIONS_OWED_WORDS, code: 'connections-owed', detail: why })
      return
    }
    note()
    log('[wallet] a Delete or Clear data of wallet connections could not be written down, so nothing was forgotten')
    throw new ConnectionsNotRead(`${why}, so nothing was forgotten`)
  }

  /** The file as it would be written for the records a page's grants are written for, and the layout that text has. */
  function render (persisted: readonly ConnectionRecord[]): { readonly text: string, readonly layout: KeptLayout } {
    const composed = composeKept(shape, persisted, layout)
    const rest = layout.top === '' ? '' : `,${layout.top}`
    return { text: `{"version":${String(FILE_VERSION)},"records":[${composed.parts.join(',')}]${rest}}\n`, layout: composed.layout }
  }

  /**
   * The file for the records held, cut to what a start reads: the oldest records that carry no switch-off and no key this build does not know go first, in memory too, so
   * that what is held is what the file says. Undefined when the file would still be larger than that, which is then not written.
   */
  function fitted (): { readonly text: string, readonly layout: KeptLayout } | undefined {
    const persisted = records.filter((record) => !isLocalPrincipal(record.principal))
    let out = render(persisted)
    const going = new Set<ConnectionRecord>()
    for (let pass = 0; pass < 3; pass += 1) {
      let excess = Buffer.byteLength(out.text) - maxFileBytes
      if (excess <= 0) break
      for (const record of persisted) {
        if (excess <= 0) break
        if (going.has(record) || record.switchedOff.length > 0 || layout.carried.has(keyOf(record.principal, record.code))) continue
        going.add(record)
        excess -= Buffer.byteLength(shape.write(record)) + 1
      }
      out = render(persisted.filter((record) => !going.has(record)))
    }
    if (Buffer.byteLength(out.text) > maxFileBytes) return undefined
    if (going.size > 0) records = records.filter((record) => !going.has(record))
    return out
  }

  /** A change that was not written holds for this run only, and the person is told once, in the report and on the wallet page. Always false. */
  function unsave (why: string): false {
    const held = `${why}, so nothing is written and a change holds for this run only`
    log(`[wallet] ${held}`)
    if (unsaved === undefined) options.noteProblem?.({ summary: CONNECTIONS_UNSAVED_WORDS, code: 'connections-unsaved', detail: held })
    unsaved = held
    return false
  }

  /** Writes the file whole. Why nothing was written, or undefined when it was: a disk that refuses, or more than a start reads. Never throws. */
  function attempt (): string | undefined {
    if (dir === undefined) return undefined
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const out = fitted()
      if (out === undefined) return 'the site connections would be too large for a start to read'
      writeFileBehind(join(dir, CONNECTIONS_FILE), out.text, 0o600)
      layout = out.layout
      unsaved = undefined
      return undefined
    } catch (error) {
      return `the site connections could not be saved: ${(error as Error).message}`
    }
  }

  /** Writes the file whole for a change the person made. False when nothing was written, which is then told. Never throws. */
  function write (): boolean {
    const why = attempt()
    return why === undefined ? true : unsave(why)
  }

  /** Never throws: what is held in memory stands for this run, and a disk that refuses must not undo the person's switch. */
  function save (): void {
    if (blocked !== undefined) {
      if (!told) log(`[wallet] ${blocked}, so nothing is written over it and a change holds for this run only`)
      told = true
    } else {
      write()
    }
    for (const listener of [...listeners]) listener()
  }

  function put (record: ConnectionRecord): void {
    records = [...records.filter((held) => !sameCaller(held, record.principal, record.code)), record]
  }

  function forgetChoices (drop: (principal: string) => boolean): void {
    const edit = triage.edit((state) => ({ ok: true, state: withoutChoices(state, drop) }))
    if (!edit.ok) throw new Error(`the address choices could not be forgotten: ${edit.reason}`)
  }

  /**
   * Everything under what goes: the records (those made at or before `what.at`, when it has one), the address choices (unless `choices` is false), and the items kept that name it, readable
   * or not. Only an item that names nothing that goes stays. Returns whether the file is to be written.
   */
  function forgetNow (what: Forget, choices: boolean): boolean {
    const goes = forgetting(what)
    if (choices) forgetChoices(goes.principal)
    const before = records.length
    records = records.filter((record) => !(goes.principal(record.principal) && (what.at === undefined || record.connectedAt <= what.at)))
    const held = notes()
    const staying = layout.kept.filter((_, at) => {
      const named = held[at]?.named
      return named === undefined || !goes.named(named)
    })
    const dropped = layout.kept.length - staying.length
    if (dropped > 0) layout = { ...layout, kept: staying }
    return records.length !== before || dropped > 0
  }

  /**
   * A Delete or Clear data. A file that is left as it is cannot be forgotten from, so the forget is written down for the first start that reads it, the address choices (a store of
   * their own) and what this run holds are forgotten now, and ConnectionsOwed is thrown so that it is reported and never counted as done. The choices are not left for that start:
   * one the person made since would be taken out with them.
   */
  function forgetWhere (what: Forget): void {
    if (blocked !== undefined) {
      oweForget(what, blocked)
      if (forgetNow(what, true)) save()
      throw new ConnectionsOwed(`${blocked}, so the forget is written down and made at the first start that can read the file`)
    }
    // Done only once the file holds it: a change an earlier save could not write is still owed to the disk, however little this one changed.
    if (!forgetNow(what, true) && unsaved === undefined) return
    save()
    if (unsaved !== undefined) throw new Error('the site connections could not be saved, so they are forgotten for this run only and the file still holds them')
  }

  /**
   * Makes the forgets written down while the file was left as it is, and writes the file at once, since a forget is owed until the file holds it. A forget takes the records made
   * at or before the time it was written down: one that is made again, because an earlier payment did not land or could not be taken off the list, takes nothing made since.
   * An entry that is not a forget this build wrote stays on the list and is told to a report.
   */
  function payOwed (): void {
    const paid = owed?.pay((what) => {
      if ((forgetNow(what, false) || unsaved !== undefined) && !write()) throw new Error('the site connections could not be saved')
    })
    if (paid === undefined) return
    if (paid.made > 0) log(`[wallet] ${String(paid.made)} written down Delete or Clear data of wallet connections made`)
    if (paid.stuck > 0) log(`[wallet] ${String(paid.stuck)} written down Delete or Clear data of wallet connections could not be taken off the list once they were made, so they are tried again at the next start and take nothing made since`)
    if (paid.stuck + paid.failed > 0) options.noteProblem?.({ summary: CONNECTIONS_OWED_UNPAID_WORDS, code: 'connections-owed-unpaid', detail: `${String(paid.failed)} could not be made, ${String(paid.stuck)} could not be taken off the list once made` })
  }

  /** Whether the list of forgets written down could not be read at this start: a record made before one it holds is live, and a change to it must carry the time of the change, or a payment at a later start takes it. */
  const owedUnread = (): boolean => owed?.unreadable() === true

  /** The time a change of the person's to `held` leaves it: the record's own, or the time of the change when a forget may be owed to it. */
  const changedAt = (held: ConnectionRecord | undefined): number => held === undefined || owedUnread() ? now() : held.connectedAt

  /** The file the forgets written down were to take records out of is set aside, or every site was forgotten: what they were to take out is gone, and a connection made from now on is not theirs to take back. */
  function dropOwed (why: string): void {
    const { dropped, left } = owed?.clear() ?? { dropped: 0, left: 0 }
    if (left !== 0) {
      log(`[wallet] ${left === undefined ? 'Some' : String(left)} written down Delete or Clear data of wallet connections could not be taken off the list, so they are tried at the next start and take nothing made since`)
      options.noteProblem?.({ summary: CONNECTIONS_OWED_UNPAID_WORDS, code: 'connections-owed-unpaid', detail: `${left === undefined ? 'an unknown number' : String(left)} could not be taken off the list: ${why}` })
    }
    if (dropped === 0) return
    log(`[wallet] ${String(dropped)} written down Delete or Clear data of wallet connections dropped: ${why}`)
    options.noteProblem?.({ summary: CONNECTIONS_OWED_DROPPED_WORDS, code: 'connections-owed-dropped', detail: `${String(dropped)} dropped: ${why}` })
  }

  function unread (): UnreadReading | undefined {
    const reading: UnreadReading | undefined = blocked !== undefined
      ? { kind: 'file', copied: loaded.copied === true, count: 0, items: [], everySite: true, words: wholeFileWords(loaded.copied === true) }
      : unreadOf(layout, notes(), carriedNames())
    const lost = [unsaved === undefined ? '' : UNSAVED_PAGE_WORDS, notRemembered ? FULL_PAGE_WORDS : ''].filter((words) => words !== '').join(' ')
    if (lost === '') return reading
    return reading === undefined ? { kind: 'unsaved', copied: false, count: 0, items: [], everySite: false, words: lost } : { ...reading, words: `${reading.words} ${lost}` }
  }

  /** A switch-off the file has no room for is not remembered: the person and the report are told, once. */
  function cannotRemember (why: string): void {
    log(`[wallet] ${why}, so a switch-off is not remembered`)
    if (notRemembered) return
    notRemembered = true
    options.noteProblem?.({ summary: CONNECTIONS_FULL_WORDS, code: 'connections-full', detail: why })
    for (const listener of [...listeners]) listener()
  }

  function setAside (): SetAsideResult {
    const whole = blocked !== undefined
    const going = whole ? 0 : layout.kept.length + layout.carried.size + (layout.top === '' ? 0 : 1)
    if (dir === undefined || (!whole && going === 0)) return { ok: false, reason: 'nothing' }
    let copy: string
    try {
      copy = setAsideCopy(join(dir, CONNECTIONS_FILE), String(now()))
    } catch (error) {
      log(`[wallet] the site connections file could not be copied, so nothing was set aside: ${(error as Error).message}`)
      return { ok: false, reason: 'copy-failed' }
    }
    const before = { blocked, layout, records, unsaved }
    blocked = undefined
    if (!whole) records = withReadableMarks(records, layout.kept, switchedOn)
    layout = whole ? NO_KEPT : { ...layout, kept: [], carried: new Map(), top: '' }
    const why = attempt()
    if (why !== undefined) {
      // No change of the person's is lost by a set-aside that is refused, so it is not told as one.
      log(`[wallet] ${why}, so nothing was set aside`)
      blocked = before.blocked
      layout = before.layout
      records = before.records
      unsaved = before.unsaved
      return { ok: false, reason: 'not-saved' }
    }
    if (whole) dropOwed('the file was set aside')
    log(`[wallet] ${whole ? 'the site connections file was' : `${String(going)} items were`} set aside; a copy of the file is kept as ${copy}`)
    for (const listener of [...listeners]) listener()
    return { ok: true, copy, items: going }
  }

  // A file that is not there keeps the list: a file put back later still holds the records it was written down for, and the time spares those made since.
  if (loaded.absent !== true && blocked === undefined) payOwed()

  return {
    get: (principal, code) => records.find((record) => sameCaller(record, principal, code)),
    list: () => records,
    connected (principal, codes, how) {
      if (!isChoicePrincipal(principal)) return
      if (records.length + codes.length > MAX_CHOICES) {
        // Refused for room, and a record the caller already has is the one a forget may be owed to: it takes the time of the person's say.
        const held = owedUnread() ? codes.flatMap((code) => records.find((record) => sameCaller(record, principal, code)) ?? []) : []
        if (held.length === 0) return
        for (const record of held) put({ ...record, connectedAt: now() })
        save()
        return
      }
      for (const code of codes) put({ principal, code, connectedAt: now(), how, switchedOff: records.find((record) => sameCaller(record, principal, code))?.switchedOff ?? [] })
      save()
    },
    isSwitchedOff: (principal, code, group) => records.find((record) => sameCaller(record, principal, code))?.switchedOff.includes(group) === true,
    marksUnknown (principal) {
      if (blocked !== undefined || layout.top !== '') return true
      const held = notes()
      const carried = carriedNames()
      if (held.length === 0 && carried.length === 0) return false
      const asker = namedBy(principal)
      return asker === undefined || held.some((each) => each.named === undefined || mayBe(each.named, asker)) || carried.some((named) => named === undefined || mayBe(named, asker))
    },
    unread,
    setAside,
    copies () {
      try {
        if (dir === undefined) return []
        return copiesBeside(join(dir, CONNECTIONS_FILE))
      } catch {
        return []
      }
    },
    switchOff (principal, code, group) {
      if (!isChoicePrincipal(principal) || parseStandardCode(code) === null || !isGroupId(group)) return
      // The person's last say on the group is off, whether or not the file has room to remember it: a set-aside does not turn it on again.
      switchedOn.get(keyOf(principal, code))?.delete(group)
      const held = records.find((record) => sameCaller(record, principal, code))
      if (held?.switchedOff.includes(group) === true) {
        // Off already, and said again: when a forget may be owed to the record, it is the person's say after the Delete, and the record is not the Delete's to take.
        if (!owedUnread()) return
        put({ ...held, connectedAt: now() })
        save()
        return
      }
      if (held === undefined && records.length >= MAX_CHOICES) return cannotRemember('the most connection records are held')
      if ((held?.switchedOff.length ?? 0) >= MAX_MARKED_GROUPS) return cannotRemember('the most switched-off groups of one record are held')
      put({ principal, code, connectedAt: changedAt(held), how: held?.how ?? 'asked', switchedOff: [...held?.switchedOff ?? [], group] })
      save()
    },
    switchOn (principal, code, group) {
      if (isChoicePrincipal(principal) && parseStandardCode(code) !== null && isGroupId(group)) {
        const key = keyOf(principal, code)
        switchedOn.set(key, (switchedOn.get(key) ?? new Set()).add(group))
      }
      const held = records.find((record) => sameCaller(record, principal, code))
      if (held === undefined || !held.switchedOff.includes(group)) return
      put({ ...held, connectedAt: changedAt(held), switchedOff: held.switchedOff.filter((marked) => marked !== group), how: 'asked' })
      save()
    },
    forget (origin, keeping = []) {
      forgetWhere({ kind: 'site', origin, keeping })
    },
    forgetPrincipals (principals) {
      forgetWhere({ kind: 'principals', principals })
    },
    forgetAllSites () {
      if (blocked === undefined) payOwed()
      forgetWhere({ kind: 'every-site' })
      dropOwed('every site was forgotten')
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
