// What the person chose to run on the fly: for each site, the integrations of its own it may run for itself alone. A choice is the
// declaration the person saw (its id and hash), the name it was shown under and the codes it answers, so the router can tell at
// once that a site has one; the declaration itself is read again from the site's files whenever its host starts, and must hash to
// the hash chosen. Built over a path, or over `null` for a private session, which keeps everything in memory and writes no file.
// It lives in a file of its own and never in settings.json, which a private session is copied from. A choice this build cannot read (a newer
// build wrote it, or a hand edit left it) is kept as the file has it through every save, with the keys of a choice it reads that it does not
// know and the keys of the file; a choice it keeps this way chooses nothing.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import { parseStandardCode } from '../../broker/policy/standard-code.js'
import { DebouncedWriter } from '../storage/debounced-writer.js'
import { readStoredFile } from './stored-file.js'
import type { Log } from './stored-file.js'
import { NO_KEPT, scanKept, writtenMembers } from './kept-list.js'
import type { KeptLayout, KeptShape } from './kept-list.js'
import { composeReplacing, fileText, valueOfMember, writtenElements } from './kept-stores.js'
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

export interface OnTheFlyChoices {
  /** True when the choices are kept on disk. */
  readonly persistent: boolean
  /** The choices of one site, in the order they were made. */
  ofSite: (origin: string) => readonly OnTheFlyChoice[]
  get: (origin: string, declarationId: string) => OnTheFlyChoice | undefined
  /** Keeps the choice, replacing the site's choice for the same declaration. False when it is not one this store would read back. */
  put: (choice: OnTheFlyChoice) => boolean
  /** Forgets one integration of one site, or all of the site's when `declarationId` is absent. */
  forget: (origin: string, declarationId?: string) => void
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

/** A choice is an object this build reads; the keys of one that it does not know stay with it for as long as it is the choice they came with. */
const choiceShape = (origin: string): KeptShape<OnTheFlyChoice> => ({
  read: (value) => readChoice(origin, value),
  keyOf: (choice) => choice.declarationId,
  known: CHOICE_KEYS,
  fingerprintOf: (choice) => choice.declarationHash,
  write: ({ origin: _origin, ...rest }) => JSON.stringify(rest),
  limit: { max: MAX_CHOICES_PER_SITE, keep: 'first' }
})

/** A site is an origin with a list of choices, some of which this build may not read; any other member of `sites` is kept as written. */
const siteShape = (read: KeptShape<Site>['read'], write: KeptShape<Site>['write']): KeptShape<Site> => ({
  read,
  write,
  keyOf: (site) => site.origin,
  nameOf: (value) => Array.isArray(value) && typeof value[0] === 'string' ? value[0] : undefined,
  limit: { max: MAX_CHOICE_SITES, keep: 'last' }
})

export function createOnTheFlyChoices (filePath: string | null, log: Log = (message) => { console.warn(message) }): OnTheFlyChoices {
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
      console.error('[orivon] failed to persist the integrations chosen to run on the fly:', error)
      throw error
    }
  }

  /** Reads the file on first use. A file that is missing starts the store empty; one that is corrupt or of another version is copied beside itself first. */
  function load (): void {
    if (loaded) return
    loaded = true
    if (filePath === null) return
    const read = readStoredFile(filePath, FILE_VERSION, log, { object: SITES_KEY })
    if (read.kind !== 'read') {
      blocked = read.kind === 'unreadable' && !read.kept
      return
    }
    const members = writtenMembers(read.text, SITES_KEY) ?? []
    const texts = new Map(members.map((member) => [(member.value as [string, unknown])[0], member.text]))
    const shape = siteShape((value) => {
      const [origin, list] = value as [string, unknown]
      if (!isOrigin(origin) || !Array.isArray(list)) return undefined
      const inner = scanKept(choiceShape(origin), writtenElements(list, valueOfMember(texts.get(origin))), '')
      return inner.records.length === 0 && inner.layout.kept.length === 0 ? undefined : { origin, choices: inner.records, layout: inner.layout }
    }, () => '')
    const scanned = scanKept(shape, members, unknownMembers(undefined, read.text, FILE_KEYS))
    layout = scanned.layout
    for (const site of scanned.records) sites.set(site.origin, site)
    const inside = [...sites.values()].reduce((sum, site) => sum + site.layout.kept.length, 0)
    if (layout.kept.length + inside > 0) log('[integrations] some integrations chosen to run on the fly cannot be read by this build and are kept as the file has them')
  }

  function trim (): void {
    for (const [origin, site] of sites) {
      if (sites.size <= MAX_CHOICE_SITES) break
      if (site.layout.kept.length === 0) sites.delete(origin)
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
    put: (choice) => {
      load()
      if (!isOrigin(choice.origin) || readChoice(choice.origin, choice) === undefined) return false
      const own = sites.get(choice.origin)
      const others = (own?.choices ?? []).filter((each) => each.declarationId !== choice.declarationId)
      // Re-inserted, so the map's order is the order of the last write.
      sites.delete(choice.origin)
      sites.set(choice.origin, { origin: choice.origin, choices: [...others, choice].slice(-MAX_CHOICES_PER_SITE), layout: own?.layout ?? NO_KEPT })
      trim()
      writer?.schedule()
      return true
    },
    forget: (origin, declarationId) => {
      load()
      const held = sites.get(origin)
      if (held === undefined || held.choices.length === 0) return
      const kept = declarationId === undefined ? [] : held.choices.filter((choice) => choice.declarationId !== declarationId)
      if (kept.length === held.choices.length) return
      if (kept.length === 0 && held.layout.kept.length === 0) sites.delete(origin)
      else sites.set(origin, { ...held, choices: kept })
      writer?.schedule()
    },
    forgetAll: () => {
      load()
      if (![...sites.values()].some((site) => site.choices.length > 0)) return
      for (const [origin, site] of sites) {
        if (site.layout.kept.length === 0) sites.delete(origin)
        else sites.set(origin, { ...site, choices: [] })
      }
      writer?.schedule()
    },
    sites: () => {
      load()
      return [...sites].flatMap(([origin, site]) => site.choices.length === 0 ? [] : [origin])
    },
    flush: async () => { await writer?.flush() }
  }
}
