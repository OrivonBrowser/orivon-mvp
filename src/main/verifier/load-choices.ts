// What the person chose for each site about where it loads from: one source of its records, and whether two sources are
// compared; and the names of the broad grants (../consent/broad-grants.ts) they confirmed it may keep when it loads from a
// server, each for the transport (https or http) they confirmed it over. Read synchronously, because the partition stamp (./partition-stamp.ts) cannot wait on a disk read.
// Built over a path, or over `null` for a private session, which keeps everything in memory and writes no file. An entry this build cannot
// read (a newer build wrote it, or a hand edit left it), and one past the room the file has, is kept as the file has it through every save, with
// the keys of an entry it reads that it does not know and the keys of the file; what it keeps this way loads nothing, except that a cross-check it
// cannot read counts as on. A choice the person makes anew for a site replaces the members of the site's entry that this build does not know, so
// the latest choice is the one a newer build finds; a forget of a site, or of everything, takes out all the file holds under it, and a forget of the
// confirmations alone takes out the confirmations (the members of an entry that are named for grants), never the source or the cross-check, so an entry
// that cannot be told apart is kept and said so. A file that cannot be used as a whole is left as it is, except bytes that are not JSON, which start an
// empty store once their copy is read back.
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isRowId } from '../../protocols/resolution/load-order.js'
import type { TableSource } from '../../protocols/resolution/load-order.js'
import { HELD_TRANSPORTS } from '../../protocols/resolution/walk.js'
import { isRowHandle } from '../../protocols/scheme-claims.js'
import type { HeldTransport } from '../../protocols/resolution/walk.js'
import type { HostLoadChoice, LoadChoice } from '../../protocols/verifier-host/protocol.js'
import { ALL_SITES, ForgetOwed, ForgetStuck, STILL_OWED_WORDS, UNPAID_REFUSES_CHOICES, createChoicesOwed, noteUnpaid, unfinishedWords } from '../integrations/choices-owed.js'
import type { ChoicesOwed } from '../integrations/choices-owed.js'
import type { OwedWords } from '../integrations/releases-owed.js'
import { NO_KEPT, keepsName, scanKept, writtenMembers } from '../integrations/kept-list.js'
import type { Kept, KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { addCounts, composeReplacing, countKept, fileText, keepsNamed, noteStore, prefixed, unreadMembersOf, valueOfMember, withExtras, withoutNamed, writtenElements } from '../integrations/kept-stores.js'
import { isRecord, isStoredFileBlocked, mustLeave, readStoredFile } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'
import { asWritten, rawMembers, unknownMembers } from '../integrations/unread-rows.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { DebouncedWriter } from '../storage/debounced-writer.js'
import { isLoadableRow } from './installed-sources.js'

/** Whether a row is one of the registry's load order now, and not one Orivon turned off; until the registry is there, any row id the table can spell is. */
export const rowKnownIn = <T extends TableSource>(registry: { readonly entries: () => readonly T[], readonly revocationOf: (entry: T) => string | undefined } | undefined) => (row: string): boolean =>
  registry === undefined ? isRowId(row) : isLoadableRow(registry.entries(), registry.revocationOf, row)

/** The most origins remembered; past it the one written longest ago is forgotten. */
export const MAX_CHOICE_ORIGINS = 5000

/** The most confirmations remembered for one site, a grant confirmed over both transports counting twice; past it the one confirmed longest ago is forgotten, and asked about again. */
export const MAX_CONFIRMED_GRANTS = 256

/** The longest name of a grant kept; `grantKey` never makes a longer one. */
const MAX_GRANT_KEY = 1024

const FILE_VERSION = 1
const SITES_KEY = 'sites'
const ENTRY_KEYS: ReadonlySet<string> = new Set(['from', 'crossCheck', 'confirmedGrants'])
const FILE_KEYS: ReadonlySet<string> = new Set(['version', SITES_KEY])
const STORE = 'load-choices'
const LOAD_CHOICES_FILE = 'load-choices.json'
const OWED_WORDS: OwedWords = { store: 'load-choices-owed', what: 'The forgets owed to the site load choices', file: 'load-choices-owed.json', storeFile: LOAD_CHOICES_FILE }
const WORDS = { area: STORE, what: 'The site load choices' } as const
const GRANTS = 'confirmedGrants'
const NO_GRANTS: readonly string[] = []

const NO_CHOICE: LoadChoice = { crossCheck: false }

/** What is chosen when the file is left as it is and so cannot be told: no source, and the comparison on, since a site compared is never less safe than one that is not. */
const IN_DOUBT: LoadChoice = { crossCheck: true }

/** `origin` is the site that changed, or null when many did. */
export type LoadChoiceListener = (origin: string | null) => void

interface Stored {
  from?: string
  crossCheck?: true
  /** `<transport> <grantKey>`, or `<transport>:<row> <grantKey>` for one that holds only while the integration `row` serves the site; oldest first, each once; absent when none. */
  confirmedGrants?: string[]
  /** The elements of the list of confirmations that this build cannot read, as the file wrote them: they stay in the list as long as the list does. */
  unreadGrants?: string[]
  /** The members of the entry this build cannot read, by key, as the file wrote them: keys it does not know, and known keys whose value it cannot read. A key the entry is given anew leaves it. */
  rest?: ReadonlyMap<string, string>
  /** The entry as the file wrote it, while it holds no answer this build reads and the person has given none: it is written back as it was. */
  raw?: string
}

const isGrantKey = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_GRANT_KEY

const isTransport = (value: unknown): value is HeldTransport => (HELD_TRANSPORTS as readonly unknown[]).includes(value)

const confirmationOf = (transport: HeldTransport, key: string, row?: string): string => `${row === undefined ? transport : `${transport}:${row}`} ${key}`

/** The transport, the row when it is held to one, and the `grantKey` a stored confirmation names, or undefined when it is no confirmation. */
function parseConfirmation (value: unknown): { transport: HeldTransport, row: string | undefined, key: string } | undefined {
  if (typeof value !== 'string') return undefined
  const space = value.indexOf(' ')
  const [transport, row, ...more] = value.slice(0, space).split(':')
  const key = value.slice(space + 1)
  return space > 0 && more.length === 0 && isTransport(transport) && (row === undefined || isRowHandle(row)) && isGrantKey(key) ? { transport, row, key } : undefined
}

/** The confirmations of a stored list worth keeping: each once, the newest up to the cap. */
const keptConfirmations = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter((each) => parseConfirmation(each) !== undefined) as string[])].slice(-MAX_CONFIRMED_GRANTS) : []

/** Whether the key of a member of an entry this build does not know is about grants: a newer build's list of confirmations is named like the one this build writes. */
const GRANT_LIKE = /grant|confirm/i
const isGrantLike = (key: string): boolean => key === GRANTS || (GRANT_LIKE.test(key) && !/^(from|source|crossCheck|compare)/i.test(key))

/** The members of the entry that this build cannot read and that are about the choice of a source, not the confirmations. */
const choiceMembers = (stored: Stored): [string, string][] => [...stored.rest ?? []].filter(([key]) => !isGrantLike(key))

/** The members of the entry that this build cannot read and that are about grants. */
const grantMembers = (stored: Stored): [string, string][] => [...stored.rest ?? []].filter(([key]) => isGrantLike(key))

/** Whether the entry holds a source or a cross-check, or a member this build cannot read that may be one. */
const holdsChoices = (stored: Stored): boolean => stored.from !== undefined || stored.crossCheck === true || choiceMembers(stored).length > 0

const holdsGrants = (stored: Stored): boolean => stored.confirmedGrants !== undefined || stored.unreadGrants !== undefined || grantMembers(stored).length > 0

const isEmpty = (stored: Stored): boolean => !holdsChoices(stored) && !holdsGrants(stored)

/** Whether the entry holds a member that is about the source and that this build cannot read: a choice made anew replaces it. */
const holdsUnreadChoices = (stored: Stored): boolean => choiceMembers(stored).length > 0

/** Whether the site is compared across two sources: a cross-check this build cannot read counts as on, since a site compared is never less safe than one that is not. */
const crossChecked = (stored: Stored): boolean => stored.crossCheck === true || stored.rest?.has('crossCheck') === true

/** The entry the person's choice makes: `from` and `crossCheck` as chosen, the confirmations as they were, and no other member of the entry that this build cannot read. */
function answered (stored: Stored, from: string | undefined, crossCheck: boolean): Stored {
  const grants = grantMembers(stored)
  return {
    ...(from !== undefined && { from }),
    ...(crossCheck && { crossCheck: true as const }),
    ...(stored.confirmedGrants !== undefined && { confirmedGrants: stored.confirmedGrants }),
    ...(stored.unreadGrants !== undefined && { unreadGrants: stored.unreadGrants }),
    ...(grants.length > 0 && { rest: new Map(grants) })
  }
}

/** The entry with the readable confirmations `confirmations`, the elements and the members it cannot read staying as they were. */
function withGrants (stored: Stored, confirmations: string[]): Stored {
  const { confirmedGrants: _grants, raw: _raw, ...others } = stored
  return { ...others, ...(confirmations.length > 0 && { confirmedGrants: confirmations }) }
}

/** The entry without any confirmation, one it cannot read included. */
function withoutGrants (stored: Stored): Stored {
  const { confirmedGrants: _grants, unreadGrants: _unread, rest: _rest, raw: _raw, ...others } = stored
  const members = choiceMembers(stored)
  return { ...others, ...(members.length > 0 && { rest: new Map(members) }) }
}

/** The entry as the file holds it: what the person answered, then the members this build cannot read. */
function entryText ({ from, crossCheck, confirmedGrants, unreadGrants, rest, raw }: Stored): string {
  if (raw !== undefined) return raw
  const answers = JSON.stringify({ ...(from !== undefined && { from }), ...(crossCheck === true && { crossCheck }) })
  const listed = confirmedGrants !== undefined || unreadGrants !== undefined ? [`"${GRANTS}":[${[...(confirmedGrants ?? []).map((each) => JSON.stringify(each)), ...unreadGrants ?? []].join(',')}]`] : []
  return withExtras(answers, [...listed, ...rest?.values() ?? []].join(','))
}

/** What the entry `entry` of the file, written as `text`, says, or undefined when it says nothing this build reads and holds nothing it cannot. */
function storedOf (text: string | undefined, entry: Readonly<Record<string, unknown>>): Stored | undefined {
  const { from, crossCheck, confirmedGrants } = entry
  const confirmations = keptConfirmations(confirmedGrants)
  const unread = new Set<string>([
    ...(from !== undefined && !isRowId(from) ? ['from'] : []),
    ...(crossCheck !== undefined && typeof crossCheck !== 'boolean' ? ['crossCheck'] : []),
    ...(confirmedGrants !== undefined && !Array.isArray(confirmedGrants) ? ['confirmedGrants'] : [])
  ])
  const rest = unreadMembersOf(text, entry, ENTRY_KEYS, unread)
  const unreadGrants = unreadConfirmations(text, confirmedGrants)
  const answers: Stored = {
    ...(isRowId(from) && { from }),
    ...(crossCheck === true && { crossCheck: true as const }),
    ...(confirmations.length > 0 && { confirmedGrants: confirmations }),
    ...(unreadGrants.length > 0 && { unreadGrants })
  }
  if (rest.size === 0) return isEmpty(answers) ? undefined : answers
  return isEmpty(answers) ? { rest, ...(text === undefined ? {} : { raw: text }) } : { ...answers, rest }
}

/** The elements of the list of confirmations that this build cannot read, as the file wrote them. */
function unreadConfirmations (text: string | undefined, confirmedGrants: unknown): string[] {
  if (!Array.isArray(confirmedGrants)) return []
  const member = text === undefined ? undefined : rawMembers(text)?.findLast((each) => each.key === GRANTS)
  return writtenElements(confirmedGrants, valueOfMember(member?.member)).filter(({ value }) => parseConfirmation(value) === undefined).map(({ value, text: written }) => asWritten(written, value))
}

/** A site and its entry: a member of `sites` whose key is an origin and whose value is an object with an answer this build reads or a member it cannot; any other member is kept as written. */
type Entry = readonly [origin: string, stored: Stored]

const entryShape = (read: KeptShape<Entry>['read'], write: KeptShape<Entry>['write']): KeptShape<Entry> => ({
  read,
  write,
  keyOf: ([origin]) => origin,
  nameOf: (value) => Array.isArray(value) && typeof value[0] === 'string' ? value[0] : undefined,
  limit: { max: MAX_CHOICE_ORIGINS, keep: 'last' }
})

/** Whether `value` is the origin of an http(s) page exactly as the browser spells one. */
function isOrigin (value: string): boolean {
  try {
    const parsed = new URL(value)
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.origin === value
  } catch {
    return false
  }
}

/** What a request to the verifier host says of `choice`: nothing for a site with none. */
export function hostFieldsOf (choice: LoadChoice): HostLoadChoice {
  return { ...(choice.from !== undefined && { loadFrom: choice.from }), ...(choice.crossCheck && { crossCheck: true as const }), ...(choice.holdUnchecked !== undefined && { holdUnchecked: choice.holdUnchecked }), ...(choice.holdsSiteData === true && { holdsSiteData: true as const }) }
}

export class LoadChoicesStore {
  /** Insertion order is write order, so the first key is the one written longest ago. */
  private readonly sites = new Map<string, Stored>()
  private readonly listeners = new Set<LoadChoiceListener>()
  private readonly writer: DebouncedWriter | null
  /** Where the entries of the file that this build cannot read stand among the ones it holds, and the members of the file it does not know. */
  private layout: KeptLayout = NO_KEPT
  /** The file is there and could be neither read nor copied beside itself: nothing is written over it. */
  private blocked = false
  private loaded = false
  private debts: ChoicesOwed | undefined

  /** `knownRow` says whether a row is one of the load order's now: the registry's data-gathering rows. Without it any row id the table can spell is. */
  private readonly log: Log
  private readonly sink: Log

  constructor (private readonly filePath: string | null, private readonly knownRow: (row: string) => boolean = isRowId, log: Log = (message) => { console.warn(message) }) {
    this.log = prefixed(log, STORE)
    this.sink = log
    this.writer = filePath === null ? null : new DebouncedWriter(async () => { this.writeNow() })
  }

  get persistent (): boolean {
    return this.filePath !== null
  }

  /** The choice for a site; `{ crossCheck: false }` when it has none. A cross-check this build cannot read counts as on. */
  get (origin: string): LoadChoice {
    this.load()
    if (this.blocked) return IN_DOUBT
    const stored = this.sites.get(origin)
    if (stored === undefined) return NO_CHOICE
    // A source the person removed since they chose it is no choice: the site follows their order again.
    return { ...(stored.from !== undefined && this.knownRow(stored.from) && { from: stored.from }), crossCheck: crossChecked(stored) }
  }

  /** The sites the person chose `row` for: main reads them here, never from the host's message, before it answers a call for a row the table has Off. None for a store this build cannot read. */
  choosingOrigins (row: string): string[] { this.load(); return this.blocked || !this.knownRow(row) ? [] : [...this.sites].filter(([, stored]) => stored.from === row).map(([origin]) => origin) }

  /** Loads the site from `row` rather than by the person's order; undefined goes back to the order. A row that is not one of the table's is refused, and so is any choice while the file cannot be written over or holds an entry for the site that this build cannot read: it would act for this run only, or erase that entry. */
  setFrom (origin: string, row: string | undefined): boolean {
    if (!isOrigin(origin) || (row !== undefined && !this.knownRow(row))) return false
    this.load()
    if (this.refuses(origin)) return false
    const stored = this.sites.get(origin) ?? {}
    if (stored.from === row && !holdsUnreadChoices(stored)) return true
    this.keep(origin, answered(stored, row, crossChecked(stored)))
    return true
  }

  /** Compares two sources for the site, or stops. Refused as `setFrom` refuses. */
  setCrossCheck (origin: string, on: boolean): boolean {
    if (!isOrigin(origin)) return false
    this.load()
    if (this.refuses(origin)) return false
    const stored = this.sites.get(origin) ?? {}
    if (crossChecked(stored) === on && !holdsUnreadChoices(stored)) return true
    this.keep(origin, answered(stored, stored.from, on))
    return true
  }

  /** The grants the person let the site keep when it loads from a server over `transport`, by `grantKey`, oldest first: those held to no row, and those held to `row`, the integration serving the site now. A confirmation over https never covers a load over http. */
  confirmedGrants (origin: string, transport: HeldTransport, row?: string): readonly string[] {
    this.load()
    const confirmed = this.sites.get(origin)?.confirmedGrants
    if (confirmed === undefined) return NO_GRANTS
    return confirmed.flatMap((each) => { const parsed = parseConfirmation(each); return parsed?.transport === transport && (parsed.row === undefined || parsed.row === row) ? [parsed.key] : [] })
  }

  /** Adds the keys to what the site may keep when it loads over `transport`, only while the integration `row` serves it when one is given. A listener is not told: where the site loads from did not change. A site whose list of confirmations is no list is not written to; its confirmations are asked for again. */
  confirmGrants (origin: string, keys: readonly string[], transport: HeldTransport, row?: string): void {
    if (!isOrigin(origin) || !isTransport(transport) || (row !== undefined && !isRowHandle(row))) return
    this.load()
    if (this.refuses(origin)) return
    const stored = this.sites.get(origin) ?? {}
    if (stored.rest?.has(GRANTS) === true) return
    const known = stored.confirmedGrants ?? []
    const added = [...new Set(keys.filter(isGrantKey))].map((key) => confirmationOf(transport, key, row)).filter((confirmation) => !known.includes(confirmation))
    if (added.length === 0) return
    this.keep(origin, withGrants(stored, [...known, ...added].slice(-MAX_CONFIRMED_GRANTS)), false)
  }

  /**
   * Forgets the source and the cross-check chosen for one site, not the grants it confirmed: `forgetConfirmedGrants` is theirs. What the entry holds that this
   * build cannot read of the choice goes with it, and so does an entry for the site that this build cannot read at all.
   */
  forget (origin: string): void {
    this.load()
    this.refuseWhileBlocked(origin)
    const stored = this.sites.get(origin)
    const named = keepsName(this.layout, origin)
    if (!named && (stored === undefined || !holdsChoices(stored))) return
    if (named) this.layout = withoutNamed(this.layout, (name) => name === origin)
    if (stored !== undefined) this.replace(origin, answered(stored, undefined, false))
    this.changed(origin)
  }

  /**
   * Forgets the confirmations of one site, the ones this build cannot read included, and no other member of its entry: the source and the cross-check stay. An entry the file
   * keeps for the site because it is past the room is split the same way. An entry this build cannot read at all cannot be split, so it stays whole, and the store says so.
   */
  forgetConfirmedGrants (origin: string): void {
    this.load()
    this.refuseWhileBlocked(origin)
    const stored = this.sites.get(origin)
    const item = this.layout.kept.find((each) => each.name === origin)
    const keptEntry = item?.record as Entry | undefined
    if (item !== undefined && keptEntry === undefined) {
      this.log('an entry this build cannot read holds the site, so its confirmations are not told apart from the rest of it and it is kept')
      noteProblem({ area: STORE, summary: `${WORDS.what}: the entry for a site was kept whole, because this build cannot read it and cannot tell what it holds apart: any confirmations in it were not forgotten.`, code: 'grants-kept', detail: LOAD_CHOICES_FILE })
    }
    const splits = keptEntry !== undefined && holdsGrants(keptEntry[1])
    const ownHolds = stored !== undefined && holdsGrants(stored)
    if (!splits && !ownHolds) return
    if (splits) this.layout = this.withoutGrantsOf(item as Kept, keptEntry as Entry)
    if (ownHolds) this.replace(origin, withoutGrants(stored))
    this.writer?.schedule()
  }

  /** Forgets the confirmations, over every transport, of grants the site no longer holds: `held` is the `grantKey`s of the broad grants it holds now. A grant given again is then asked about again. A confirmation this build cannot read is not one it can tell is held, and stays. */
  retainConfirmedGrants (origin: string, held: readonly string[]): void {
    this.load()
    const stored = this.sites.get(origin)
    if (stored?.confirmedGrants === undefined) return
    const kept = stored.confirmedGrants.filter((each) => held.includes(parseConfirmation(each)?.key ?? ''))
    if (kept.length === stored.confirmedGrants.length) return
    this.replace(origin, withGrants(stored, kept))
    this.writer?.schedule()
  }

  /** Forgets everything remembered, for every site, whatever the file holds under it: what this build cannot read of a site goes with it. Members of the file that name no site stay. Throws when a forget stays owed or the list of them cannot be read: choices are then still refused. */
  forgetAll (): void {
    this.clearEverySite()
    if (this.owed().pending()) throw new ForgetStuck(STILL_OWED_WORDS)
  }

  private clearEverySite (): void {
    this.load()
    this.refuseWhileBlocked(ALL_SITES)
    this.owed().clear()
    const named = keepsNamed(this.layout, isOrigin)
    if (this.sites.size === 0 && !named) return
    const choicesChanged = named || [...this.sites.values()].some(holdsChoices)
    this.sites.clear()
    this.layout = withoutNamed(this.layout, isOrigin)
    if (choicesChanged) this.changed(null)
    else this.writer?.schedule()
  }

  /** Returns the removal. */
  onChange (listener: LoadChoiceListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async flush (): Promise<void> {
    await this.writer?.flush()
  }

  /** The layout with the entry `item` keeps for a site, which this build reads (`entry`), without its confirmations; the entry goes when nothing else is left of it. */
  private withoutGrantsOf (item: Kept, entry: Entry): KeptLayout {
    const [origin, stored] = entry
    const rest = withoutGrants(stored)
    const kept = this.layout.kept.flatMap((each) => each !== item ? [each] : isEmpty(rest) ? [] : [{ ...each, text: `${JSON.stringify(origin)}:${entryText(rest)}`, record: [origin, rest] as Entry }])
    return { ...this.layout, kept }
  }

  /** The forgets this store owes, kept beside its file and made at the first load that reads the file. */
  private owed (): ChoicesOwed {
    this.debts ??= createChoicesOwed(this.filePath, OWED_WORDS, this.sink)
    return this.debts
  }

  /** A forget that the file being left as it is keeps from being made is written down for the first start that reads it, and refused so that whoever asked says it did not finish. */
  private refuseWhileBlocked (entry: string): void {
    if (!this.blocked) return
    const written = this.owed().owe(entry)
    const why = `the file that keeps the site load choices cannot be changed safely, so this was ${written ? 'written down, and is made at the first start that can read the file' : 'not forgotten, and could not be written down either'}`
    throw written ? new ForgetOwed(why) : new Error(why)
  }

  /** Makes the forgets written down while the file could not be read, and writes the file at once, since a forget is owed until the file holds it. */
  private payOwed (): void {
    if (this.filePath === null) return
    noteUnpaid(this.owed().pay((entry) => {
      if (entry === ALL_SITES) {
        this.clearEverySite()
      } else {
        this.forget(entry)
        this.forgetConfirmedGrants(entry)
      }
      this.writeNow()
    }), OWED_WORDS, UNPAID_REFUSES_CHOICES)
  }

  /** Why a choice for the site is not taken while a forget of its choices is not finished (`ChoicesOwed.unfinished`), or undefined when none is. */
  private unfinishedFor (origin: string): string | undefined {
    const why = this.filePath === null ? undefined : this.owed().unfinished((entry) => entry === ALL_SITES || entry === origin, () => { this.payOwed() })
    return why === undefined ? undefined : unfinishedWords(why, OWED_WORDS)
  }

  /** Why a choice for the site is not taken, in words the person reads, or undefined when it is: the file is left as it is, or it holds an entry for the site that this build cannot read and a new choice would replace. */
  refusalOf (origin: string): string | undefined {
    this.load()
    if (this.blocked) return 'The file that keeps these choices cannot be changed safely, so this choice was not kept.'
    if (keepsName(this.layout, origin)) return 'The file that keeps these choices holds an entry for this site that this version of Orivon cannot read, so this choice was not kept.'
    return this.unfinishedFor(origin)
  }

  /** Whether a choice for the site is not taken; says so in the log. */
  private refuses (origin: string): boolean {
    const why = this.refusalOf(origin)
    if (why !== undefined) this.log(`a choice is not kept: ${why}`)
    return why !== undefined
  }

  private keep (origin: string, stored: Stored, announce = true): void {
    // Re-inserted, so the map's order is the order of the last write.
    this.sites.delete(origin)
    if (!isEmpty(stored)) {
      this.sites.set(origin, stored)
      this.trim()
    }
    if (announce) this.changed(origin)
    else this.writer?.schedule()
  }

  /** Puts `stored` where the site's entry is, or takes the entry away when it holds nothing. */
  private replace (origin: string, stored: Stored): void {
    if (isEmpty(stored)) this.sites.delete(origin)
    else this.sites.set(origin, stored)
  }

  /** Reads the file on first use. A file that is missing starts the store empty; one that is corrupt or of another version is copied beside itself first. An entry this build would not itself have written is kept as the file has it, and holds nothing. */
  private load (): void {
    if (this.loaded) return
    this.loaded = true
    if (this.filePath === null) return
    const read = readStoredFile(this.filePath, FILE_VERSION, this.log, { object: SITES_KEY, ownNote: true })
    this.blocked = mustLeave(read) || isStoredFileBlocked(this.filePath)
    if (read.kind !== 'read') {
      noteStore(WORDS, read, 0, LOAD_CHOICES_FILE)
      // Bytes that are not JSON, copied, start the store over: what the forgets owed were to take out is gone, and a choice made from now on is not theirs to take back. A file that is not there keeps them for a file put back; `unfinishedFor` makes them again before a choice for their site is kept.
      const dropped = this.blocked || read.kind === 'absent' ? 0 : this.owed().clear()
      if (dropped > 0) this.log(`${String(dropped)} forgets owed to the site load choices are dropped: the file they were to take choices out of is not there to read`)
      return
    }
    const members = writtenMembers(read.text, SITES_KEY) ?? []
    const texts = new Map(members.map((member) => [(member.value as [string, unknown])[0], member.text]))
    const shape = entryShape((value) => {
      const [origin, entry] = value as [string, unknown]
      if (!isOrigin(origin) || !isRecord(entry)) return undefined
      const stored = storedOf(valueOfMember(texts.get(origin)), entry)
      return stored === undefined ? undefined : [origin, stored]
    }, () => '')
    const scanned = scanKept(shape, members, unknownMembers(undefined, read.text, FILE_KEYS))
    this.layout = scanned.layout
    for (const [origin, stored] of scanned.records) this.sites.set(origin, stored)
    const holding = scanned.records.filter(([, stored]) => stored.rest !== undefined || stored.unreadGrants !== undefined).length
    const counts = addCounts(countKept(scanned.layout), { unread: holding, over: 0 })
    if (counts.unread + counts.over > 0) this.log(`${String(counts.unread + counts.over)} site load choices hold something this build cannot read, or are past the room it has; the file keeps it as it has it`)
    noteStore(WORDS, undefined, counts, LOAD_CHOICES_FILE)
    this.payOwed()
  }

  /** Forgets the origins written longest ago past the cap, except the ones that hold members of the file this build cannot read, and what the file kept under the names it forgets. */
  private trim (): void {
    for (const [origin, stored] of this.sites) {
      if (this.sites.size <= MAX_CHOICE_ORIGINS) break
      if (stored.rest !== undefined || stored.unreadGrants !== undefined) continue
      this.sites.delete(origin)
      this.layout = withoutNamed(this.layout, (name) => name === origin)
    }
  }

  private changed (origin: string | null): void {
    this.writer?.schedule()
    for (const listener of [...this.listeners]) listener(origin)
  }

  private writeNow (): void {
    if (this.filePath === null || this.blocked) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const shape = entryShape(() => undefined, ([origin, stored]) => `${JSON.stringify(origin)}:${entryText(stored)}`)
      const composed = composeReplacing(shape, [...this.sites], this.layout)
      writeFileAtomic(this.filePath, fileText([`"version":${String(FILE_VERSION)}`, `"${SITES_KEY}":{${composed.parts.join(',')}}`], this.layout.top))
      this.layout = composed.layout
    } catch (error) {
      console.error(`[${STORE}] failed to persist site load choices:`, error)
      throw error
    }
  }
}
