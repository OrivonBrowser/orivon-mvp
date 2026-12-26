// What the person told the browser about reading a website for a caller: an Allow is kept in the profile (for a loopback or plain-http caller, whose origin another
// server may hold next, for the run only), a Not now for the run alone, and so is a
// Refuse all, which turns down every website a site asks about. The key is
// the pair (caller, website), so one integration's Allow reads nothing for another and one website's Allow reaches no other website. The file is
// the person's to edit and a newer build may write more into it than this one reads: an entry this build cannot read is carried through every
// write and never acts as an answer, and a file that cannot be read at all is set aside with a copy, blocks writes, and leaves every website asked.
import { isPersistableKey, parsePrincipal, type Principal } from '../../../broker/policy/principal.js'
import { MAX_KEPT_ANSWERS } from './limits.js'
import { siteOfCaller } from './fetch-record.js'

export type Answer = 'allow' | 'deny'

/** Where the answers are kept between runs. `load` returns the parsed file, or undefined when there is none, and throws when the file exists and cannot be read. */
export interface AnswerStorage {
  load (): unknown
  save (file: unknown): void
  /** Keeps a copy of the file as it is, once, beside it. */
  setAside (): void
}

export interface AnswerCounts {
  /** Allows kept and readable. */
  readonly allowed: number
  /** Entries in the file this build cannot read, carried as they are. */
  readonly unreadable: number
  /** The file could not be read as a whole: nothing is written, and every website is asked. */
  readonly blocked: boolean
  /** The callers the person has refused every website for, in this run: a count, never which. */
  readonly refusedAll: number
}

export interface OriginAnswers {
  get (caller: Principal, origin: string): Answer | undefined
  /** Kept in the profile, unless the caller's origin is one nothing is kept for. */
  allow (caller: Principal, origin: string): void
  /** Kept for the run. */
  deny (caller: Principal, origin: string): void
  /** Every website `caller` asks about and has no answer for is refused, for the run: never written to the file, so the next run asks again. */
  refuseAll (caller: Principal): void
  refusesAll (caller: Principal): boolean
  /** Forgets every answer the site's callers gave or hold, and every answer about the site as a website to read: the readable ones, repeats included, and the unreadable ones that name it. */
  forgetSite (site: string): void
  forgetAll (): void
  counts (): AnswerCounts
}

interface Kept { readonly caller: Principal, readonly origin: string, readonly at: number }

const FILE_VERSION = 1
const keyOf = (caller: Principal, origin: string): string => `${caller}\n${origin}`

/** An entry read: a caller principal this build parses and a website origin, with a time. Anything else is left as it is. */
function readEntry (value: unknown): Kept | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { caller, origin, at } = value as Record<string, unknown>
  if (typeof caller !== 'string' || parsePrincipal(caller) === null || typeof origin !== 'string' || !/^https:\/\/[^/?#\s]+$/.test(origin) || typeof at !== 'number' || !Number.isFinite(at)) return undefined
  return { caller, origin, at }
}

const namesSite = (entry: unknown, site: string): boolean => JSON.stringify(entry).includes(site)

export function createOriginAnswers (storage: AnswerStorage | undefined, now: () => number): OriginAnswers {
  const allowed = new Map<string, Kept>()
  const denied = new Set<string>()
  const refusedAll = new Set<Principal>()
  /** Entries of the file this build cannot read, in the order they were found. */
  let unreadable: unknown[] = []
  /** Fields of the file beside the list, which a newer build may have written. */
  let beside: Record<string, unknown> = {}
  let blocked = false

  if (storage !== undefined) {
    try {
      const file = storage.load()
      if (file !== undefined) {
        const { version, allowed: list, ...rest } = (typeof file === 'object' && file !== null ? file : {}) as Record<string, unknown>
        if (version !== FILE_VERSION || !Array.isArray(list)) throw new Error('not a file of answers this build reads')
        beside = rest
        for (const entry of list) {
          const read = readEntry(entry)
          if (read === undefined) unreadable.push(entry)
          else if (isPersistableKey(read.caller)) allowed.set(keyOf(read.caller, read.origin), read)
        }
        trim()
      }
    } catch (error) {
      blocked = true
      console.error('[web-fetch] the answers could not be read, every website is asked again:', error instanceof Error ? error.message : 'unknown error')
      try { storage.setAside() } catch { /* the copy is a courtesy: the file itself is never written while blocked */ }
    }
  }

  /** The newest answers stay: the map holds them oldest first. */
  function trim (): void {
    for (const key of allowed.keys()) {
      if (allowed.size <= MAX_KEPT_ANSWERS) break
      allowed.delete(key)
    }
  }

  function persist (): void {
    if (storage === undefined || blocked) return
    try {
      storage.save({ ...beside, version: FILE_VERSION, allowed: [...unreadable, ...[...allowed.values()].filter((kept) => isPersistableKey(kept.caller))] })
    } catch (error) {
      console.error('[web-fetch] the answers could not be saved:', error instanceof Error ? error.message : 'unknown error')
    }
  }

  return {
    get (caller, origin) {
      const key = keyOf(caller, origin)
      if (allowed.has(key)) return 'allow'
      return denied.has(key) ? 'deny' : undefined
    },
    allow (caller, origin) {
      const key = keyOf(caller, origin)
      denied.delete(key)
      allowed.delete(key)
      allowed.set(key, { caller, origin, at: now() })
      trim()
      persist()
    },
    deny (caller, origin) {
      denied.add(keyOf(caller, origin))
    },
    refuseAll (caller) {
      refusedAll.add(caller)
    },
    refusesAll: (caller) => refusedAll.has(caller),
    forgetSite (site) {
      for (const [key, entry] of allowed) if (siteOfCaller(entry.caller) === site || entry.origin === site) allowed.delete(key)
      for (const key of denied) {
        const [caller = '', origin = ''] = key.split('\n')
        if (siteOfCaller(caller) === site || origin === site) denied.delete(key)
      }
      for (const caller of refusedAll) if (siteOfCaller(caller) === site) refusedAll.delete(caller)
      unreadable = unreadable.filter((entry) => !namesSite(entry, site))
      persist()
    },
    forgetAll () {
      allowed.clear()
      denied.clear()
      refusedAll.clear()
      unreadable = []
      beside = {}
      persist()
    },
    counts: () => ({ allowed: allowed.size, unreadable: unreadable.length, blocked, refusedAll: refusedAll.size })
  }
}
