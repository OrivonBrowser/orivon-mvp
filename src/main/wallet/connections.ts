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
// A mark the person made is never undone by what this build cannot read. A record it cannot read stays in the file as written through
// every save and never acts, and a mark made for the caller it names is written beside it: a build that can read it then finds a repeat,
// which it does not take as an answer either. The sites such a record may name (every site, when it names none that can be told), and
// a site whose record carries a key this build does not know, have marks that are not known, and `marksUnknown` says so. A file that is
// not one it reads at all is copied aside, left as it is and not written over; a switch-off is then held for the run only. Nothing
// leaves the file but on the person's say (`setAside`), after a copy of the whole file.
import { constants, copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { isGroupId, parseStandardCode } from '../../broker/policy/standard-code.js'
import { MAX_CHOICES, forgetSite, isChoicePrincipal } from '../../wallet/address-groups.js'
import type { TriageState } from '../../wallet/address-groups.js'
import { NO_KEPT, composeKept, scanKept, writtenList } from '../integrations/kept-list.js'
import type { Kept, KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { MAX_FILE_BYTES, isRecord, readStoredFile } from '../integrations/stored-file.js'
import { unknownMembers } from '../integrations/unread-rows.js'
import { CONNECTIONS_BLOCKED_WORDS, ConnectionsNotRead, connectionsKeptWords, keptRecordsWords, wholeFileWords } from './connections-words.js'
import type { SetAsideResult, UnreadItem, UnreadReading } from './connections-words.js'
import { isLocalPrincipal } from './triage-store.js'
import type { TriageStore } from './triage-store.js'

export { CONNECTIONS_BLOCKED_WORDS, ConnectionsNotRead, connectionsKeptWords }
export type { SetAsideResult, UnreadItem, UnreadReading }
export const CONNECTIONS_FILE = 'connections.json'
const FILE_VERSION = 1
const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'records'])

/** How the connection was made: the person answered the question, or the site's Level 4 score made it without one. */
export type ConnectionHow = 'asked' | 'level-4'

export interface ConnectionRecord {
  readonly principal: string
  readonly code: string
  readonly connectedAt: number
  readonly how: ConnectionHow
  /** The groups of the code the person took back from the caller and has not put back since. */
  readonly switchedOff: readonly string[]
}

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

const MAX_LISTED = 20
const MAX_NAME_CHARS = 100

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
  /** Whether what the person switched off for `principal` is not known: the file was not read, or a record it holds that this build cannot read may name `principal`. `isSwitchedOff` can then say false for what is switched off, which is not an answer. */
  marksUnknown: (principal: string) => boolean
  /** What the file holds that this build does not use, or undefined when it holds none. */
  unread: () => UnreadReading | undefined
  /**
   * The person's say that what `unread` shows is to go. Copies the whole file beside itself first, as `connections.set-aside-<time>.json`, and only then writes
   * the file without the kept items; a file that is not read as a whole is replaced by one that holds what was switched off since the start. Changes nothing when the copy or the write fails.
   */
  setAside: () => SetAsideResult
  /**
   * Delete for one site: its records, its marks and its per-site address choices, and those of the integrations it brought, except the principals in `keeping` (integrations
   * that stay in the browser). Throws when the choices could not be forgotten, or (ConnectionsNotRead) the file was not read, and then forgets nothing.
   */
  forget: (origin: string, keeping?: readonly string[]) => void
  /** Delete for integrations that were removed from the browser: their records, marks and address choices. The site's own and every other integration's stay. Throws when the choices could not be forgotten, or (ConnectionsNotRead) the file was not read, and then forgets nothing. */
  forgetPrincipals: (principals: readonly string[]) => void
  /** Clear data's "Site settings and permissions": the records, marks and address choices of every site. An integration's stay. Throws ConnectionsNotRead when the file was not read, and then forgets nothing. */
  forgetAllSites: () => void
  onChange: (listener: () => void) => () => void
}

const KEYS: ReadonlySet<string> = new Set(['principal', 'code', 'connectedAt', 'how', 'switchedOff'])
const MAX_MARKED_GROUPS = 32

function readMarks (value: unknown): readonly string[] | undefined {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_MARKED_GROUPS) return undefined
  if (!value.every((group) => typeof group === 'string' && isGroupId(group)) || new Set(value).size !== value.length) return undefined
  return value as string[]
}

/** The record an item of the file is, or undefined when this build cannot read it. A key it does not know does not stop the rest being read: `shape.known` carries it. */
function readRecord (value: unknown): ConnectionRecord | undefined {
  if (!isRecord(value)) return undefined
  const { principal, code, connectedAt, how, switchedOff } = value
  if (!isChoicePrincipal(principal) || parsePrincipal(principal) === null) return undefined
  if (typeof code !== 'string' || parseStandardCode(code) === null) return undefined
  if (typeof connectedAt !== 'number' || !Number.isFinite(connectedAt) || (how !== 'asked' && how !== 'level-4')) return undefined
  const marks = readMarks(switchedOff)
  return marks === undefined ? undefined : { principal, code, connectedAt, how, switchedOff: marks }
}

const keyOf = (principal: string, code: string): string => `${principal}\n${code}`

const shape: KeptShape<ConnectionRecord> = {
  read: readRecord,
  keyOf: (record) => keyOf(record.principal, record.code),
  known: KEYS,
  write: (record) => JSON.stringify(record),
  limit: { max: MAX_CHOICES, keep: 'last' }
}

/** Who a principal in a kept record names: a site, or one of a site's integrations, as the origin it says it has. `principal` is the principal exactly as this build spells it, when the record spells it so. */
interface Named {
  readonly kind: 'site' | 'integration' | 'other'
  readonly key: string
  readonly principal: string | undefined
}

/** The caller a principal text names, in any spelling of its origin; undefined when it names none that can be told. */
function namedBy (text: unknown): Named | undefined {
  if (typeof text !== 'string') return undefined
  const parsed = parsePrincipal(text)
  if (parsed?.kind === 'site' || parsed?.kind === 'integration') return { kind: parsed.kind, key: parsed.origin, principal: text }
  if (parsed !== null) return { kind: 'other', key: text, principal: text }
  if (text.startsWith('integration:')) {
    const rest = text.slice('integration:'.length)
    const origin = isolationKeyFromUrl(rest.includes('#') ? rest.slice(0, rest.indexOf('#')) : rest)
    return origin === null ? undefined : { kind: 'integration', key: origin, principal: undefined }
  }
  if (text.startsWith('internal:') || text.includes('#')) return undefined
  const origin = isolationKeyFromUrl(text)
  return origin === null ? undefined : { kind: 'site', key: origin, principal: undefined }
}

/** Whether a record that names `held` may stand for `asker`. An integration is told from its siblings only when both are spelled exactly. */
function mayBe (held: Named, asker: Named): boolean {
  if (held.kind !== asker.kind || held.key !== asker.key) return false
  return held.kind !== 'integration' || held.principal === undefined || asker.principal === undefined || held.principal === asker.principal
}

/** What a kept item of the file says: who it names, the code it says it has, and whether this build could read it all the same (a repeat, or one past the most it holds). */
interface KeptNote {
  readonly named: Named | undefined
  readonly code: string | undefined
  readonly readable: boolean
}

function noteOf (kept: Kept): KeptNote {
  let value: unknown
  try {
    value = JSON.parse(kept.text)
  } catch {
    return { named: undefined, code: undefined, readable: false }
  }
  const item = isRecord(value) ? value : {}
  return { named: namedBy(item['principal']), code: typeof item['code'] === 'string' ? item['code'] : undefined, readable: readRecord(value) !== undefined }
}

/** What a file held, and, when it is a file that could not be used, why nothing is written over it. */
interface Loaded {
  readonly records: ConnectionRecord[]
  readonly layout: KeptLayout
  readonly blocked?: string
  /** For a file that is blocked: whether a copy of it was made beside it. */
  readonly copied?: boolean
}

function load (dir: string, log: (message: string) => void): Loaded {
  const read = readStoredFile(join(dir, CONNECTIONS_FILE), FILE_VERSION, log, { list: 'records' })
  if (read.kind === 'absent') return { records: [], layout: NO_KEPT }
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

/** A name for a person to read: what it is cut to, with nothing in it that moves the text around. */
function shown (text: string): string {
  const plain = text.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '?')
  const chars = [...plain]
  return chars.length <= MAX_NAME_CHARS ? plain : `${chars.slice(0, MAX_NAME_CHARS - 3).join('')}...`
}

function itemOf (kept: Kept, each: KeptNote): UnreadItem {
  const names = each.named === undefined ? 'no site that can be told' : each.named.kind === 'integration' ? shown(`an integration of ${each.named.key}`) : shown(each.named.key)
  const why = kept.repeat === true ? 'repeats an earlier record of the same site and code' : kept.record !== undefined ? 'lies past the most records this version holds' : 'is in a form this version does not know'
  return { names, why }
}

/** The principal a key of `layout.carried` (`<principal>\n<code>`) names. */
const principalOfKey = (key: string): string => key.slice(0, key.indexOf('\n'))

export function createConnections (options: ConnectionsOptions): Connections {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const now = options.now ?? Date.now
  const { dir, triage } = options
  const maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES
  const loaded: Loaded = dir === undefined ? { records: [], layout: NO_KEPT } : load(dir, log)
  /** Why the file is left as it is, until the person sets it aside. */
  let blocked = loaded.blocked
  let records: ConnectionRecord[] = loaded.records
  /** Where the items of the file that are not records stand among the ones that are, and the members of the file this build does not know. */
  let layout: KeptLayout = loaded.layout
  let noted: { readonly of: KeptLayout, readonly notes: readonly KeptNote[] } | undefined
  let carriedNoted: { readonly of: KeptLayout, readonly names: readonly (Named | undefined)[] } | undefined
  const listeners = new Set<() => void>()
  let told = false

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
  if (blocked === undefined && layout.kept.length > 0) {
    const unreadable = notes().filter((each) => !each.readable).length
    const untold = notes().filter((each) => each.named === undefined).length
    options.noteProblem?.({ summary: connectionsKeptWords(layout.kept.length, untold > 0), code: 'connections-kept', detail: `${String(layout.kept.length)} kept as written: ${String(unreadable)} cannot be read, ${String(layout.kept.length - unreadable)} repeat a caller and code or lie past the most held, ${String(untold)} name no site that can be told` })
  }

  /** A Delete or Clear data that cannot see the file cannot say what it forgot: it throws, before anything is forgotten, so it is reported and never counted as done. */
  function mustBeRead (): void {
    if (blocked === undefined) return
    note()
    throw new ConnectionsNotRead(`${blocked}, so nothing was forgotten`)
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

  /** Writes the file whole. False when nothing was written: a disk that refuses, or more than a start reads. Never throws. */
  function write (): boolean {
    if (dir === undefined) return true
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const out = fitted()
      if (out === undefined) {
        log('[wallet] the site connections would be too large for a start to read, so nothing is written and a change holds for this run only')
        return false
      }
      writeFileAtomic(join(dir, CONNECTIONS_FILE), out.text, 0o600)
      layout = out.layout
      return true
    } catch (error) {
      log(`[wallet] the site connections could not be saved: ${(error as Error).message}`)
      return false
    }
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

  /** Everything under what goes: the records, the address choices, and the items kept that name it, readable or not. Only an item that names nothing that goes stays. */
  function forgetWhere (goes: Forgetting): void {
    mustBeRead()
    forgetChoices(goes.principal)
    const before = records.length
    records = records.filter((record) => !goes.principal(record.principal))
    const held = notes()
    const staying = layout.kept.filter((_, at) => {
      const named = held[at]?.named
      return named === undefined || !goes.named(named)
    })
    const dropped = layout.kept.length - staying.length
    if (dropped > 0) layout = { ...layout, kept: staying }
    if (records.length !== before || dropped > 0) save()
  }

  function unread (): UnreadReading | undefined {
    if (blocked !== undefined) return { kind: 'file', copied: loaded.copied === true, count: 0, items: [], everySite: true, words: wholeFileWords(loaded.copied === true) }
    if (layout.kept.length === 0) return undefined
    const held = notes()
    const everySite = held.some((each) => each.named === undefined)
    return {
      kind: 'records',
      copied: false,
      count: layout.kept.length,
      items: layout.kept.slice(0, MAX_LISTED).map((kept, at) => itemOf(kept, held[at] as KeptNote)),
      everySite,
      words: keptRecordsWords(layout.kept.length, everySite)
    }
  }

  function setAside (): SetAsideResult {
    const whole = blocked !== undefined
    if (dir === undefined || (!whole && layout.kept.length === 0)) return { ok: false, reason: 'nothing' }
    const copy = `connections.set-aside-${String(now())}.json`
    try {
      copyFileSync(join(dir, CONNECTIONS_FILE), join(dir, copy), constants.COPYFILE_EXCL)
    } catch (error) {
      log(`[wallet] the site connections file could not be copied, so nothing was set aside: ${(error as Error).message}`)
      return { ok: false, reason: 'copy-failed' }
    }
    const before = { blocked, layout }
    const going = whole ? 0 : layout.kept.length
    blocked = undefined
    layout = whole ? NO_KEPT : { ...layout, kept: [] }
    if (!write()) {
      blocked = before.blocked
      layout = before.layout
      return { ok: false, reason: 'not-saved' }
    }
    log(`[wallet] ${whole ? 'the site connections file' : String(going)} ${whole ? 'was' : 'records were'} set aside; a copy of the file is kept as ${copy}`)
    for (const listener of [...listeners]) listener()
    return { ok: true, copy, records: going }
  }

  return {
    get: (principal, code) => records.find((record) => sameCaller(record, principal, code)),
    list: () => records,
    connected (principal, codes, how) {
      if (!isChoicePrincipal(principal) || records.length + codes.length > MAX_CHOICES) return
      for (const code of codes) put({ principal, code, connectedAt: now(), how, switchedOff: records.find((record) => sameCaller(record, principal, code))?.switchedOff ?? [] })
      save()
    },
    isSwitchedOff: (principal, code, group) => records.find((record) => sameCaller(record, principal, code))?.switchedOff.includes(group) === true,
    marksUnknown (principal) {
      if (blocked !== undefined) return true
      const held = notes()
      const carried = carriedNames()
      if (held.length === 0 && carried.length === 0) return false
      const asker = namedBy(principal)
      return asker === undefined || held.some((each) => each.named === undefined || mayBe(each.named, asker)) || carried.some((named) => named === undefined || mayBe(named, asker))
    },
    unread,
    setAside,
    switchOff (principal, code, group) {
      if (!isChoicePrincipal(principal) || parseStandardCode(code) === null || !isGroupId(group)) return
      const held = records.find((record) => sameCaller(record, principal, code))
      if (held === undefined && records.length >= MAX_CHOICES) return
      if (held?.switchedOff.includes(group) === true || (held?.switchedOff.length ?? 0) >= MAX_MARKED_GROUPS) return
      put({ principal, code, connectedAt: held?.connectedAt ?? now(), how: held?.how ?? 'asked', switchedOff: [...held?.switchedOff ?? [], group] })
      save()
    },
    switchOn (principal, code, group) {
      const held = records.find((record) => sameCaller(record, principal, code))
      if (held === undefined || !held.switchedOff.includes(group)) return
      put({ ...held, switchedOff: held.switchedOff.filter((marked) => marked !== group), how: 'asked' })
      save()
    },
    forget (origin, keeping = []) {
      const staysInside = (named: Named): boolean => named.kind === 'integration' && (named.principal === undefined ? keeping.some((kept) => kept.startsWith(integrationPrefix(origin))) : keeping.includes(named.principal))
      forgetWhere({
        principal: (principal) => belongsToOrigin(principal, origin) && !keeping.includes(principal),
        named: (named) => (named.kind === 'site' || named.kind === 'integration') && named.key === origin && !staysInside(named)
      })
    },
    forgetPrincipals (principals) {
      forgetWhere({ principal: (principal) => principals.includes(principal), named: (named) => named.principal !== undefined && principals.includes(named.principal) })
    },
    forgetAllSites () {
      forgetWhere({ principal: isSitePrincipal, named: (named) => named.kind === 'site' })
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
