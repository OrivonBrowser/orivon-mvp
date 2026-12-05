// The principals that made an IPNS key in the node, kept beside the verifier's other files and never emptied by clearing cached data. A key is a site's
// lasting address and lives in the node's key file, under a scope that clearing the cache does not change, so the record of who made one must outlive the
// cache too: `code-partitions.json` forgets who kept something when cached data is cleared, and a Delete that depended on it could no longer find the keys.
// A principal is written down before the node is asked for its key, and leaves only when its keys were deleted: none is dropped to make room, since one let go of is a principal
// a Delete of its site can no longer find. Durable: no Electron.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { readStoredFile } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'
import { isKeeper, originOfKeeper, siteOfKeeper } from './code-partitions.js'

export const KEYED_PRINCIPALS_FILE = 'keyed-principals.json'
/**
 * Principals the record holds for one top-level site (its origins and the integrations of them, counted by registrable domain). Past it the site's next principal is refused and nothing is dropped, so no
 * site's activity pushes out a record another site made. Each principal needed a grant from the person for the publish group; the figure is *provisional* until a measure of real use settles it.
 */
export const MAX_KEYED_PER_SITE = 256
/** Principals the record holds for every site together; past it a new principal is refused, whichever site asks. */
export const MAX_KEYED_PRINCIPALS = 4096
const AREA = 'keyed-principals'
const VERSION = 1

/** What a report may say of the record: counts and whether it is usable, never a principal. */
export interface KeyedPrincipalsReading {
  readonly principals: number
  readonly owed: number
  readonly blocked: boolean
}

interface State {
  readonly principals: ReadonlySet<string>
  /** The principals whose keys the person asked a Delete to remove and that could not be, in the order they were asked. */
  readonly owed: ReadonlySet<string>
  /** Elements of `principals` this build does not know, carried through a write. */
  readonly extra: readonly unknown[]
  /** Members of the file this build does not know, carried through a write. */
  readonly rest: Readonly<Record<string, unknown>>
  /** A file is there that this build cannot use: nothing is written over it. */
  readonly blocked: boolean
}

const EMPTY: State = { principals: new Set(), owed: new Set(), extra: [], rest: {}, blocked: false }
const BLOCKED: State = { ...EMPTY, blocked: true }

/** Whether a Delete of a site's origin can name this principal: a site, or an integration a site offers. */
const nameable = (principal: string): boolean => isKeeper(principal) && originOfKeeper(principal) !== undefined

function read (path: string, log: Log): State {
  const stored = readStoredFile(path, VERSION, log)
  if (stored.kind === 'absent') return EMPTY
  if (stored.kind === 'unreadable') return BLOCKED
  const { principals, owed, version: _version, ...rest } = stored.file
  const listed = Array.isArray(principals) ? principals as unknown[] : []
  const known = [...new Set(listed.filter((entry): entry is string => typeof entry === 'string' && nameable(entry)))]
  const extra = listed.filter((entry) => typeof entry !== 'string' || !nameable(entry))
  const owing = Array.isArray(owed) ? (owed as unknown[]).filter((entry): entry is string => typeof entry === 'string' && known.includes(entry)) : []
  return { principals: new Set(known), owed: new Set(owing), extra, rest, blocked: false }
}

export class KeyedPrincipals {
  private state: State | undefined
  private readonly path: string

  constructor (private readonly dir: string, private readonly log: Log = (line) => { console.warn(line) }) {
    this.path = join(dir, KEYED_PRINCIPALS_FILE)
  }

  /** Whether a file is there that this build cannot use. While it is, no key is made, nothing is dropped, and every principal may have made one. */
  blocked (): boolean {
    return this.loaded().blocked
  }

  /**
   * Records that the principal is about to ask the node for a key, before the ask is sent: one that times out can still land in the node. Throws when the
   * record cannot be written or used, when no Delete could name the principal, when the record has no room for it (its site holds `MAX_KEYED_PER_SITE`, or every site together `MAX_KEYED_PRINCIPALS`), and
   * while the keys the person asked to remove are still owed, so a key that Delete could not find again, or that the person already asked to be gone, is never made.
   */
  note (principal: string): void {
    const now = this.loaded()
    if (now.blocked) throw new Error('the record of who made a lasting address cannot be read, so no address is made')
    if (!nameable(principal)) throw new Error('only a site or an integration of one makes a lasting address')
    if (now.owed.has(principal)) throw new Error('the lasting addresses this site had are owed for removal, so none is made until they are gone')
    if (now.principals.has(principal)) return
    this.admit(now.principals, principal)
    const next = new Set(now.principals).add(principal)
    if (!this.commit({ ...now, principals: next })) throw new Error('the record of who made a lasting address could not be written, so no address is made')
  }

  /** Whether the principal may have made a key: true for every principal while the record cannot be used. */
  has (principal: string): boolean {
    const now = this.loaded()
    return now.blocked || now.principals.has(principal)
  }

  /** The principals that run for `origin` and made a key: the site's own, and each integration of it. Empty while the record cannot be used. */
  principalsOf (origin: string): string[] {
    return [...this.loaded().principals].filter((principal) => originOfKeeper(principal) === origin)
  }

  /** Whether the keys of the principal are owed for removal. */
  owes (principal: string): boolean {
    return this.loaded().owed.has(principal)
  }

  /** The principals whose keys are owed for removal, in the order they were asked. */
  owed (): string[] {
    return [...this.loaded().owed]
  }

  /** Writes down that the principal's keys must go and could not be removed now. False when it was not recorded: no key was made by it, or the file cannot be used or written. */
  owe (principal: string): boolean {
    const now = this.loaded()
    if (now.blocked || !now.principals.has(principal)) return false
    if (now.owed.has(principal)) return true
    return this.commit({ ...now, owed: new Set(now.owed).add(principal) })
  }

  /**
   * Takes the principal out because its keys are gone, owed or not. False when that could not be written or the record cannot be used: the principal then
   * stays, in memory as in the file, and its keys are found again by the next Delete.
   */
  drop (principal: string): boolean {
    const now = this.loaded()
    if (now.blocked) return false
    if (!now.principals.has(principal) && !now.owed.has(principal)) return true
    const principals = new Set(now.principals)
    const owed = new Set(now.owed)
    principals.delete(principal)
    owed.delete(principal)
    return this.commit({ ...now, principals, owed })
  }

  reading (): KeyedPrincipalsReading {
    const now = this.loaded()
    return { principals: now.principals.size, owed: now.owed.size, blocked: now.blocked }
  }

  /** The refusals already noted in this run, by cap: one note each, so a site that keeps asking cannot fill the notes. */
  private readonly refusals = new Set<string>()

  /** Throws, and records nothing, when `principals` holds as many as its site may or every site together may; the refusal is noted once per cap, with counts only. */
  private admit (principals: ReadonlySet<string>, principal: string): void {
    const site = siteOfKeeper(principal)
    let own = 0
    for (const each of principals) if (siteOfKeeper(each) === site) own += 1
    const cap = principals.size >= MAX_KEYED_PRINCIPALS ? 'total' : own >= MAX_KEYED_PER_SITE ? 'site' : undefined
    if (cap === undefined) return
    const words = cap === 'site' ? `${String(own)} for the site (at most ${String(MAX_KEYED_PER_SITE)})` : `${String(principals.size)} for every site (at most ${String(MAX_KEYED_PRINCIPALS)})`
    if (!this.refusals.has(cap)) {
      this.refusals.add(cap)
      noteProblem({ area: AREA, summary: `The record of who made a lasting address has no room for another principal: it holds ${words}, so no address is made for it.`, code: `keyed-full-${cap}` })
    }
    throw new Error(`the record of who made a lasting address holds ${words} principals, so no address is made`)
  }

  private loaded (): State {
    this.state ??= read(this.path, this.log)
    return this.state
  }

  /** Makes `next` the record once the file holds it. A failed write is tried once more at once, on the presumption that a file busy for a moment is common (provisional: unmeasured). */
  private commit (next: State): boolean {
    const text = JSON.stringify({ ...next.rest, version: VERSION, principals: [...next.extra, ...next.principals], owed: [...next.owed] })
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        mkdirSync(this.dir, { recursive: true })
        writeFileAtomic(this.path, text, 0o600)
        this.state = next
        return true
      } catch (error) {
        if (attempt === 1) this.log(`[verifier] the record of who made a lasting address could not be saved: ${String(error)}`)
      }
    }
    return false
  }
}
