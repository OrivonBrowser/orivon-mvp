// What the person chose to run on the fly: for each site, the integrations of its own it may run for itself alone. A choice is the
// declaration the person saw (its id and hash), the name it was shown under and the codes it answers, so the router can tell at
// once that a site has one; the declaration itself is read again from the site's files whenever its host starts, and must hash to
// the hash chosen. Built over a path, or over `null` for a private session, which keeps everything in memory and writes no file.
// It lives in a file of its own and never in settings.json, which a private session is copied from.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import { parseStandardCode } from '../../broker/policy/standard-code.js'
import { DebouncedWriter } from '../storage/debounced-writer.js'

/** The most sites remembered; past it the one written longest ago is forgotten. */
export const MAX_CHOICE_SITES = 2000
/** The most integrations remembered for one site. */
export const MAX_CHOICES_PER_SITE = 16
const MAX_KEYS = 64
const MAX_NAME = 200
const FILE_VERSION = 1
const HASH = /^[0-9a-f]{64}$/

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

export function createOnTheFlyChoices (filePath: string | null): OnTheFlyChoices {
  /** Insertion order is write order, so the first key is the site written longest ago. */
  const sites = new Map<string, OnTheFlyChoice[]>()
  let loaded = false
  const writer = filePath === null ? null : new DebouncedWriter(async () => { writeNow() })

  function writeNow (): void {
    if (filePath === null) return
    try {
      mkdirSync(dirname(filePath), { recursive: true })
      const body = Object.fromEntries([...sites].map(([origin, list]) => [origin, list.map(({ origin: _origin, ...rest }) => rest)]))
      writeFileAtomic(filePath, JSON.stringify({ version: FILE_VERSION, sites: body }, null, 2))
    } catch (error) {
      console.error('[orivon] failed to persist the integrations chosen to run on the fly:', error)
      throw error
    }
  }

  /** Reads the file on first use. A file that is missing, corrupt or of another version starts the store empty. */
  function load (): void {
    if (loaded) return
    loaded = true
    if (filePath === null) return
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[orivon] the integrations chosen to run on the fly are unreadable, starting with none:', error)
      return
    }
    if (typeof parsed !== 'object' || parsed === null || (parsed as { version?: unknown }).version !== FILE_VERSION) return
    const stored = (parsed as { sites?: unknown }).sites
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return
    for (const [origin, list] of Object.entries(stored)) {
      if (!isOrigin(origin) || !Array.isArray(list)) continue
      const kept = list.flatMap((value) => readChoice(origin, value) ?? []).slice(0, MAX_CHOICES_PER_SITE)
      if (kept.length > 0) sites.set(origin, kept)
    }
    trim()
  }

  function trim (): void {
    for (const origin of sites.keys()) {
      if (sites.size <= MAX_CHOICE_SITES) break
      sites.delete(origin)
    }
  }

  return {
    persistent: filePath !== null,
    ofSite: (origin) => {
      load()
      return sites.get(origin) ?? []
    },
    get: (origin, declarationId) => {
      load()
      return sites.get(origin)?.find((choice) => choice.declarationId === declarationId)
    },
    put: (choice) => {
      load()
      if (!isOrigin(choice.origin) || readChoice(choice.origin, choice) === undefined) return false
      const others = (sites.get(choice.origin) ?? []).filter((each) => each.declarationId !== choice.declarationId)
      // Re-inserted, so the map's order is the order of the last write.
      sites.delete(choice.origin)
      sites.set(choice.origin, [...others, choice].slice(-MAX_CHOICES_PER_SITE))
      trim()
      writer?.schedule()
      return true
    },
    forget: (origin, declarationId) => {
      load()
      const held = sites.get(origin)
      if (held === undefined) return
      const kept = declarationId === undefined ? [] : held.filter((choice) => choice.declarationId !== declarationId)
      if (kept.length === held.length) return
      if (kept.length === 0) sites.delete(origin)
      else sites.set(origin, kept)
      writer?.schedule()
    },
    forgetAll: () => {
      load()
      if (sites.size === 0) return
      sites.clear()
      writer?.schedule()
    },
    sites: () => {
      load()
      return [...sites.keys()]
    },
    flush: async () => { await writer?.flush() }
  }
}
