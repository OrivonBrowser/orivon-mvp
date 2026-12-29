// What the person chose to run on the fly: for each site, the integrations of its own it may run for itself alone. A choice is the
// declaration the person saw (its id and hash), the name it was shown under and the codes it answers, so the router can tell at
// once that a site has one; the declaration itself is read again from the site's files whenever its host starts, and must hash to
// the hash chosen. Built over a path, or over `null` for a private session, which keeps everything in memory and writes no file.
// It lives in a file of its own and never in settings.json, which a private session is copied from. A choice this build cannot read (a newer
// build wrote it, or a hand edit left it), a repeat of one, and what lies past the room a site or the file has, is kept as the file has it through
// every save, with the keys of a choice it reads that it does not know and the keys of the file; a choice it keeps this way chooses nothing.
// Forgetting a site, or one declaration of it, takes out everything the file holds under that name, what this build cannot read of it included; so does a
// choice the room has no longer for. A file that cannot be used as a whole is left as it is, except bytes that are not JSON, which start an empty store once
// their copy is read back.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import { parseStandardCode } from '../../broker/policy/standard-code.js'
import { DebouncedWriter } from '../storage/debounced-writer.js'
import { ALL_SITES, ForgetOwed, ForgetStuck, STILL_OWED_WORDS, UNPAID_REFUSES_CHOICES, createChoicesOwed, noteUnpaid, unfinishedWords } from './choices-owed.js'
import type { OwedWords } from './releases-owed.js'
import { isRecord, isStoredFileBlocked, mustLeave, readStoredFile } from './stored-file.js'
import type { Log } from './stored-file.js'
import { NO_KEPT, keepsName, scanKept, writtenMembers } from './kept-list.js'
import type { KeptLayout, KeptShape } from './kept-list.js'
import { addCounts, composeReplacing, countKept, fileText, keepsNamed, noteStore, prefixed, valueOfMember, withoutNamed, writtenElements } from './kept-stores.js'
import { unknownMembers } from './unread-rows.js'

/** The most sites remembered; past it the one written longest ago is forgotten. */
export const MAX_CHOICE_SITES = 2000
/** The most integrations remembered for one site. */
export const MAX_CHOICES_PER_SITE = 16
const MAX_KEYS = 64
const MAX_NAME = 200
const FILE_VERSION = 1
const SITES_KEY = 'sites'
const HASH = /^[0-9a-f]{64}$/
/** The keys of a choice this build reads and writes; any other key of a choice it can read is kept as the file has it. */
const CHOICE_KEYS: ReadonlySet<string> = new Set(['declarationId', 'declarationHash', 'name', 'codes', 'keys'])
const FILE_KEYS: ReadonlySet<string> = new Set(['version', SITES_KEY])
const STORE = 'on-the-fly-choices'
const CHOICES_FILE = 'on-the-fly.json'
const OWED_WORDS: OwedWords = { store: 'on-the-fly-owed', what: 'The forgets owed to the integrations chosen to run on the fly', file: 'on-the-fly-owed.json', storeFile: CHOICES_FILE }
const WORDS = { area: STORE, what: 'The integrations chosen to run on the fly' } as const

export interface OnTheFlyChoice {
  readonly origin: string
  readonly declarationId: string
  /** SHA-256 of the declaration the person chose. A site that declares it differently later is asked about again. */
  readonly declarationHash: string
  readonly name: string
  /** The codes the declaration provides, as it wrote them. */
  readonly codes: readonly string[]
  /** For a keyed code (a resolver's namespaces), the keys it serves; absent for any other. */
  readonly keys?: readonly string[]
}

export interface OnTheFlyChoicesOptions {
  /** Told, before a forget that was owed while the file was left as it is is made, which declarations of the site it takes out, so that whoever holds something for them lets go of it. */
  readonly released?: (origin: string, declarationIds: readonly string[]) => void
}

export interface OnTheFlyChoices {
  /** True when the choices are kept on disk. */
  readonly persistent: boolean
  /** The choices of one site, in the order they were made. */
  ofSite: (origin: string) => readonly OnTheFlyChoice[]
  get: (origin: string, declarationId: string) => OnTheFlyChoice | undefined
  /** Whether `ofSite` tells every choice of the site: false while the file is left as it is, and when the file holds an entry for the site, or an item of its list, that this build cannot read. */
  readsWholeFor: (origin: string) => boolean
  /**
   * Keeps the choice, replacing the site's choice for the same declaration. False when it is not one this store would read back, when the file is left as it is, when the file holds an entry for the site
   * that this build cannot read, which a choice is never written over, and while a forget of the site's choices is not finished. `refused` is then told why, in words the person reads.
   */
  put: (choice: OnTheFlyChoice, refused?: (why: string) => void) => boolean
  /** Forgets one integration of one site, or all of the site's when `declarationId` is absent: everything the file holds under that name goes, what this build cannot read of it included. Throws while the file is left as it is: the forget is written down and made at the first start that reads it. */
  forget: (origin: string, declarationId?: string) => void
  /** Forgets every site, whatever the file holds under it. Members of the file that name no site stay. Throws while the file is left as it is, as `forget` does, and when a forget stays owed or the list of them cannot be read: choices are then still refused. */
  forgetAll: () => void
  /** Every site with a choice. */
  sites: () => readonly string[]
  flush: () => Promise<void>
}

function isOrigin (value: string): boolean {
  try {
    const parsed = new URL(value)
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.origin === value
  } catch {
    return false
  }
}

const isCode = (value: unknown): value is string => typeof value === 'string' && parseStandardCode(value) !== null

/** The choice a value is, or undefined: the file is the person's to edit, so nothing is taken as it stands. */
function readChoice (origin: string, value: unknown): OnTheFlyChoice | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { declarationId, declarationHash, name, codes, keys } = value as Record<string, unknown>
  if (typeof declarationId !== 'string' || integrationPrincipal(origin, declarationId) === null) return undefined
  if (typeof declarationHash !== 'string' || !HASH.test(declarationHash)) return undefined
  if (typeof name !== 'string' || name.length === 0 || name.length > MAX_NAME) return undefined
  if (!Array.isArray(codes) || codes.length === 0 || codes.length > MAX_KEYS || !codes.every(isCode)) return undefined
  if (keys !== undefined && (!Array.isArray(keys) || keys.length > MAX_KEYS || !keys.every((key) => typeof key === 'string' && key.length > 0 && key.length <= MAX_NAME))) return undefined
  return { origin, declarationId, declarationHash, name, codes: [...codes as string[]], ...(keys === undefined ? {} : { keys: [...keys as string[]] }) }
}

/** What a site's entry holds: the choices this build reads, and where the items of its list that it cannot read stand among them. */
interface Site {
  readonly origin: string
  readonly choices: OnTheFlyChoice[]
  readonly layout: KeptLayout
}

/** The declaration an item of a site's list says it is for, read or not. */
const declarationOf = (value: unknown): string | undefined => {
  const id = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as { declarationId?: unknown }).declarationId : undefined
  return typeof id === 'string' ? id : undefined
}

/** A choice is an object this build reads; the keys of one that it does not know stay with it for as long as it is the choice they came with. The newest are read, the oldest kept. */
const choiceShape = (origin: string): KeptShape<OnTheFlyChoice> => ({
  read: (value) => readChoice(origin, value),
  keyOf: (choice) => choice.declarationId,
  nameOf: declarationOf,
  known: CHOICE_KEYS,
  fingerprintOf: (choice) => choice.declarationHash,
  write: ({ origin: _origin, ...rest }) => JSON.stringify(rest),
  limit: { max: MAX_CHOICES_PER_SITE, keep: 'last' }
})

/** A site is an origin with a list of choices, some of which this build may not read; any other member of `sites` is kept as written. */
const siteShape = (read: KeptShape<Site>['read'], write: KeptShape<Site>['write']): KeptShape<Site> => ({
  read,
  write,
  keyOf: (site) => site.origin,
  nameOf: (value) => Array.isArray(value) && typeof value[0] === 'string' ? value[0] : undefined,
  limit: { max: MAX_CHOICE_SITES, keep: 'last' }
})

export function createOnTheFlyChoices (filePath: string | null, logTo: Log = (message) => { console.warn(message) }, options: OnTheFlyChoicesOptions = {}): OnTheFlyChoices {
  const log = prefixed(logTo, STORE)
  const debts = createChoicesOwed(filePath, OWED_WORDS, logTo)
  /** Insertion order is write order, so the first key is the site written longest ago. A site with only items this build cannot read has no choices. */
  const sites = new Map<string, Site>()
  let layout: KeptLayout = NO_KEPT
  /** The file is there and could be neither read nor copied beside itself: nothing is written over it. */
  let blocked = false
  let loaded = false
  const writer = filePath === null ? null : new DebouncedWriter(async () => { writeNow() })

  function writeNow (): void {
    if (filePath === null || blocked) return
    try {
      mkdirSync(dirname(filePath), { recursive: true })
      const composed = new Map([...sites.keys()].map((origin) => {
        const site = sites.get(origin) as Site
        return [origin, composeReplacing(choiceShape(origin), site.choices, site.layout)] as const
      }))
      const shape = siteShape(() => undefined, (site) => `${JSON.stringify(site.origin)}:[${(composed.get(site.origin)?.parts ?? []).join(',')}]`)
      const written = composeReplacing(shape, [...sites.values()], layout)
      writeFileAtomic(filePath, fileText([`"version":${String(FILE_VERSION)}`, `"${SITES_KEY}":{${written.parts.join(',')}}`], layout.top))
      layout = written.layout
      for (const [origin, own] of composed) {
        const site = sites.get(origin)
        if (site !== undefined) sites.set(origin, { ...site, layout: own.layout })
      }
    } catch (error) {
      console.error(`[${STORE}] failed to persist the integrations chosen to run on the fly:`, error)
      throw error
    }
  }

  /** Reads the file on first use. A file that is missing starts the store empty; one that is corrupt or of another version is copied beside itself first. */
  function load (): void {
    if (loaded) return
    loaded = true
    if (filePath === null) return
    const read = readStoredFile(filePath, FILE_VERSION, log, { object: SITES_KEY, ownNote: true })
    blocked = mustLeave(read) || isStoredFileBlocked(filePath)
    if (read.kind !== 'read') {
      noteStore(WORDS, read, 0, CHOICES_FILE)
      // Bytes that are not JSON, copied, start the store over: what the forgets owed were to take out is gone, and a choice made from now on is not theirs to take back. A file that is not there keeps them for a file put back; `unfinishedFor` makes them again before a choice for their site is kept.
      const dropped = blocked || read.kind === 'absent' ? 0 : debts.clear()
      if (dropped > 0) log(`${String(dropped)} forgets owed to the integrations chosen to run on the fly are dropped: the file they were to take choices out of is not there to read`)
      return
    }
    const members = writtenMembers(read.text, SITES_KEY) ?? []
    const texts = new Map(members.map((member) => [(member.value as [string, unknown])[0], member.text]))
    const shape = siteShape((value) => {
      const [origin, list] = value as [string, unknown]
      if (!isOrigin(origin)) return undefined
      // An entry that holds nothing (a hand edit left `[]` or `{}`) is a site with no choice, not a member to keep and refuse every choice by.
      if ((Array.isArray(list) && list.length === 0) || (isRecord(list) && Object.keys(list).length === 0)) return { origin, choices: [], layout: NO_KEPT }
      if (!Array.isArray(list)) return undefined
      const inner = scanKept(choiceShape(origin), writtenElements(list, valueOfMember(texts.get(origin))), '')
      return inner.records.length === 0 && inner.layout.kept.length === 0 ? undefined : { origin, choices: inner.records, layout: inner.layout }
    }, () => '')
    const scanned = scanKept(shape, members, unknownMembers(undefined, read.text, FILE_KEYS))
    layout = scanned.layout
    for (const site of scanned.records) if (site.choices.length > 0 || site.layout.kept.length > 0) sites.set(site.origin, site)
    const counts = addCounts(countKept(layout), ...[...sites.values()].map((site) => countKept(site.layout)))
    const count = counts.unread + counts.over
    if (count > 0) log(`${String(count)} entries of the integrations chosen to run on the fly cannot be read by this build, or are past the room it has, and are kept as the file has them`)
    noteStore(WORDS, undefined, counts, CHOICES_FILE)
    if (filePath !== null) noteUnpaid(debts.pay(payOwed), OWED_WORDS, UNPAID_REFUSES_CHOICES)
  }

  /** The declarations of the site that a forget takes out: the one named, or every one the file holds for the site, those this build cannot read included. */
  function declarationsOf (origin: string, declarationId?: string): string[] {
    if (declarationId !== undefined) return [declarationId]
    const held = sites.get(origin)
    return [...(held?.choices.map((choice) => choice.declarationId) ?? []), ...(held?.layout.kept.flatMap((each) => each.name === undefined ? [] : [each.name]) ?? [])]
  }

  function forgetNow (origin: string, declarationId?: string): void {
    const held = sites.get(origin)
    if (declarationId === undefined) {
      if (held === undefined && !keepsName(layout, origin)) return
      sites.delete(origin)
      layout = withoutNamed(layout, (name) => name === origin)
      writer?.schedule()
      return
    }
    if (held === undefined) return
    const choices = held.choices.filter((choice) => choice.declarationId !== declarationId)
    const inner = withoutNamed(held.layout, (name) => name === declarationId)
    if (choices.length === held.choices.length && inner === held.layout) return
    if (choices.length === 0 && inner.kept.length === 0) sites.delete(origin)
    else sites.set(origin, { ...held, choices, layout: inner })
    writer?.schedule()
  }

  function forgetEverySite (): void {
    if (sites.size === 0 && !keepsNamed(layout, isOrigin)) return
    sites.clear()
    layout = withoutNamed(layout, isOrigin)
    writer?.schedule()
  }

  /** Makes a forget written down while the file was left as it is: `released` first, then the forget and the write at once, since it is owed until the file holds it. */
  function payOwed (entry: string): void {
    if (entry === ALL_SITES) {
      for (const origin of sites.keys()) options.released?.(origin, declarationsOf(origin))
      forgetEverySite()
    } else {
      const space = entry.indexOf(' ')
      const origin = space < 0 ? entry : entry.slice(0, space)
      const declarationId = space < 0 ? undefined : entry.slice(space + 1)
      options.released?.(origin, declarationsOf(origin, declarationId))
      forgetNow(origin, declarationId)
    }
    writeNow()
  }

  /** A forget that the file being left as it is keeps from being made: it is written down, and refused so that whoever asked says it did not finish. */
  function refuseWhileBlocked (entry: string): void {
    if (!blocked) return
    const written = debts.owe(entry)
    const why = `the file that keeps the integrations chosen to run on the fly cannot be changed safely, so this was ${written ? 'written down, and is made at the first start that can read the file' : 'not forgotten, and could not be written down either'}`
    throw written ? new ForgetOwed(why) : new Error(why)
  }

  /** Why a choice for the site is refused while a forget of its choices is not finished (`ChoicesOwed.unfinished`), or undefined when none is. */
  function unfinishedFor (origin: string): 'owed' | 'unreadable' | undefined {
    if (filePath === null) return undefined
    return debts.unfinished((entry) => entry === ALL_SITES || entry === origin || entry.startsWith(`${origin} `), () => { noteUnpaid(debts.pay(payOwed), OWED_WORDS, UNPAID_REFUSES_CHOICES) })
  }

  /** Forgets the sites written longest ago past the cap, except the ones that hold items this build cannot read. The file names a site once (a key it repeats keeps its last member), so no item of the top level outlives the site it is named for. */
  function trim (): void {
    for (const [origin, site] of sites) {
      if (sites.size <= MAX_CHOICE_SITES) break
      if (site.layout.kept.length > 0) continue
      sites.delete(origin)
    }
  }

  return {
    persistent: filePath !== null,
    ofSite: (origin) => {
      load()
      return sites.get(origin)?.choices ?? []
    },
    get: (origin, declarationId) => {
      load()
      return sites.get(origin)?.choices.find((choice) => choice.declarationId === declarationId)
    },
    readsWholeFor: (origin) => {
      load()
      return !blocked && !keepsName(layout, origin) && (sites.get(origin)?.layout.kept.length ?? 0) === 0
    },
    put: (choice, refused) => {
      load()
      if (!isOrigin(choice.origin) || readChoice(choice.origin, choice) === undefined) return false
      if (blocked) {
        log('the choices could not be read and the file is not written over; the choice is not kept')
        refused?.('The file that keeps these choices cannot be changed safely, so this choice was not kept.')
        return false
      }
      // An entry for the site that is no list of choices this build reads is not written over: the choice is not kept, and is asked about again.
      if (keepsName(layout, choice.origin)) {
        refused?.('The file that keeps these choices holds an entry for this site that this version of Orivon cannot read, so this choice was not kept.')
        return false
      }
      const unfinished = unfinishedFor(choice.origin)
      if (unfinished !== undefined) {
        log('a forget of the choices for this site is not finished, so the choice is not kept')
        refused?.(unfinishedWords(unfinished, OWED_WORDS))
        return false
      }
      const own = sites.get(choice.origin)
      const others = (own?.choices ?? []).filter((each) => each.declarationId !== choice.declarationId)
      const all = [...others, choice]
      // A choice the room has no longer for goes with whatever the site's list kept under its declaration, so that it does not come back at the next start.
      const gone = all.slice(0, Math.max(0, all.length - MAX_CHOICES_PER_SITE))
      const inner = gone.reduce((kept, each) => withoutNamed(kept, (name) => name === each.declarationId), own?.layout ?? NO_KEPT)
      // Re-inserted, so the map's order is the order of the last write.
      sites.delete(choice.origin)
      sites.set(choice.origin, { origin: choice.origin, choices: all.slice(-MAX_CHOICES_PER_SITE), layout: inner })
      trim()
      writer?.schedule()
      return true
    },
    forget: (origin, declarationId) => {
      load()
      refuseWhileBlocked(declarationId === undefined ? origin : `${origin} ${declarationId}`)
      forgetNow(origin, declarationId)
    },
    forgetAll: () => {
      load()
      refuseWhileBlocked(ALL_SITES)
      debts.clear()
      forgetEverySite()
      if (debts.pending()) throw new ForgetStuck(STILL_OWED_WORDS)
    },
    sites: () => {
      load()
      return [...sites].flatMap(([origin, site]) => site.choices.length === 0 ? [] : [origin])
    },
    flush: async () => { await writer?.flush() }
  }
}
