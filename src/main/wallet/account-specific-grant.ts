// The "Account (specific)" grants: what the person let one site's own integration (the Crypto it runs on the fly for that site alone) use of
// an Account, and the answers that took the question away. A grant is kept by (principal, scoped origin), apart from every row an install
// reads, so adding the same integration to the browser never carries it over: the installed integration answers for every site, and this
// grant was given for one. It names the declaration it was given for by hash, so a site that declares the integration differently is asked
// again. Only a remembered grant is written; one given for this visit, a decline and everything in a private session stay in memory. A record of
// the file that this build cannot read stays in it as it was written, in its place, through every save, and grants nothing; it goes with the grant it
// names when that is taken back (a switch, the integration's removal, a Delete, Clear data) or given anew, which a person can always do. A grant says when it was given. While
// the file cannot be used, a Delete, Clear data, switch or removal is written down beside it (`account-specific-owed.ts`) and made at the first start that can use it, taking only the grants given
// at or before the time it was written down; a Delete or Clear data is thrown as `ForgetOwed`, so that it is told as written down and never as done.
import { mkdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { ForgetOwed, noteUnpaid } from '../integrations/choices-owed.js'
import { NO_KEPT, composeKept, dropKept, scanKept, writtenList } from '../integrations/kept-list.js'
import type { KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { noteStore } from '../integrations/kept-stores.js'
import { isRecord, isStoredFileBlocked, mustLeave, readStoredFile } from '../integrations/stored-file.js'
import type { StoreProblem } from '../integrations/stored-file.js'
import { unknownMembers } from '../integrations/unread-rows.js'
import { DebouncedWriter } from '../storage/debounced-writer.js'
import { ACCOUNT_SPECIFIC_OWED_DETAIL, ACCOUNT_SPECIFIC_OWED_DROPPED_NOTE, ACCOUNT_SPECIFIC_OWED_FAILED_NOTE, ACCOUNT_SPECIFIC_OWED_FILE, ACCOUNT_SPECIFIC_OWED_NOTE, ACCOUNT_SPECIFIC_OWED_UNPAID_NOTE, ACCOUNT_SPECIFIC_OWED_WORDS, ACCOUNT_SPECIFIC_UNFINISHED_SENTENCE, createAccountSpecificOwed, takes } from './account-specific-owed.js'
import type { Forget, Owed } from './account-specific-owed.js'

/** The load a grant was given on, as the code grants record it: files Orivon checked, or a page it could not check over https or over http. */
export type GrantedUnder = 'checked' | 'unchecked-https' | 'unchecked-http'

const GRANTED_UNDER: readonly unknown[] = ['checked', 'unchecked-https', 'unchecked-http']
const HASH = /^[0-9a-f]{64}$/
const FILE_VERSION = 1
/** The file the grants are kept in, beside the registry's. */
export const accountSpecificFileOf = (userData: string): string => join(userData, 'integrations', 'account-specific.json')
/** The most grants kept; past it the one written longest ago is dropped. */
export const MAX_ACCOUNT_SPECIFIC_GRANTS = 2000
const MAX_TEXT = 200
const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'grants'])
const WORDS = { area: 'wallet', what: 'The Account (specific) grants' } as const

/** The Account the person picked for the integration. The label is shown in the site info; the ids say which Account answers. */
export interface GrantedAccount {
  readonly entryId: string
  readonly accountId: string
  readonly label: string
}

export interface AccountSpecificGrant {
  /** `integration:<origin>#<declarationId>` */
  readonly principal: string
  /** The site the integration runs for. */
  readonly origin: string
  /** SHA-256 of the declaration the person was asked about. */
  readonly declarationHash: string
  readonly account: GrantedAccount
  readonly duration: 'remembered' | 'this-time'
  readonly givenUnder?: GrantedUnder
  /** When the person gave it, in milliseconds. A record written before the time was kept says none, and is older than any forget written down. */
  readonly givenAt?: number
}

export interface AccountSpecificGrants {
  /** True when remembered grants are kept on disk. */
  readonly persistent: boolean
  /** The grant for (principal, origin) given for exactly this declaration, or undefined. A grant given for another declaration is dropped here, so the next use asks again. */
  get: (principal: string, origin: string, declarationHash: string) => AccountSpecificGrant | undefined
  /** Keeps the grant, replacing any for the same (principal, origin). False when it is not one this store would read back. */
  grant: (grant: AccountSpecificGrant) => boolean
  /** The switch of the site info: takes the grant back. Whether there was one. While the file cannot be used it is written down too, and made at the first start that can. */
  revoke: (principal: string, origin: string) => boolean
  /** What the site's integrations may use of an Account now, in the order they were given. */
  ofOrigin: (origin: string) => readonly AccountSpecificGrant[]
  /** Every grant, for the sources a hold is built from. */
  all: () => readonly AccountSpecificGrant[]
  /** The site's last page closed: what was given for this time ends, and so does every decline. A remembered grant stays. */
  endVisit: (principal: string) => void
  /** The integration is no longer one the site runs for itself (it was added to the browser): every grant of it ends, whatever its duration. A record of the file this build cannot read stays. */
  dropPrincipal: (principal: string) => void
  /** The person set aside the record that held the integration: every grant of it, and the records of the file this build cannot read that name it, at any site. Written down while the file cannot be used. */
  forgetPrincipal: (principal: string) => void
  /** The principals the records of the file that this build cannot read name for the site `origin`: they grant nothing, and a set-aside that frees the site's integrations takes them with the rest. */
  unreadPrincipalsOf: (origin: string) => readonly string[]
  /** The sites those records name: the integrations of each have a trace in the file that nothing in this build reads. */
  unreadSites: () => readonly string[]
  /** Delete: every grant of an integration of this origin, whatever its duration, except those of the principals `keeps` names (held by a record this build cannot read). How many. Throws `ForgetOwed` when the file cannot be used and the forget was written down. */
  forgetOrigin: (origin: string, keeps?: (principal: string) => boolean) => number
  /** Clear data: every grant, except those of the principals `keeps` names. How many. Throws `ForgetOwed` as `forgetOrigin` does. */
  forgetAll: (keeps?: (principal: string) => boolean) => number
  /** The person closed the notice that no Account is there to answer: later uses of the same visit fail at once. */
  decline: (principal: string, origin: string) => void
  declined: (principal: string, origin: string) => boolean
  /** Told of the site whose grants changed, by a grant given or taken back. */
  onChange: (listener: (origin: string) => void) => () => void
  flush: () => Promise<void>
}

const keyOf = (principal: string, origin: string): string => `${principal}\n${origin}`

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT

function isOrigin (value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const parsed = new URL(value)
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.origin === value
  } catch {
    return false
  }
}

/** The grant a value is, or undefined: the file is the person's to edit, so nothing is taken as it stands. */
function readGrant (value: unknown): AccountSpecificGrant | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { principal, origin, declarationHash, account, givenUnder, givenAt } = value as Record<string, unknown>
  if (typeof principal !== 'string' || !isOrigin(origin)) return undefined
  const parsed = parsePrincipal(principal)
  if (parsed?.kind !== 'integration' || parsed.origin !== origin) return undefined
  if (typeof declarationHash !== 'string' || !HASH.test(declarationHash)) return undefined
  if (typeof account !== 'object' || account === null) return undefined
  const { entryId, accountId, label } = account as Record<string, unknown>
  if (!text(entryId) || !text(accountId) || !text(label)) return undefined
  if (givenUnder !== undefined && !GRANTED_UNDER.includes(givenUnder)) return undefined
  const at = typeof givenAt === 'number' && Number.isSafeInteger(givenAt) && givenAt >= 0 ? givenAt : undefined
  // A time that is there and is none this build reads keeps the record unread, as an unknown value of another known member does: it is not read as no time and erased by a save.
  if (givenAt !== undefined && at === undefined) return undefined
  return { principal, origin, declarationHash, account: { entryId, accountId, label }, duration: 'remembered', ...(givenUnder === undefined ? {} : { givenUnder: givenUnder as GrantedUnder }), ...(at === undefined ? {} : { givenAt: at }) }
}

/** The grant as the file keeps it: a remembered one has no `duration`. */
const stored = ({ duration: _duration, ...rest }: AccountSpecificGrant): Omit<AccountSpecificGrant, 'duration'> => rest

/** The principal and the site a name made by `keyOf` is of. */
const partsOf = (name: string): readonly [string, string] => {
  const at = name.indexOf('\n')
  return [name.slice(0, at), name.slice(at + 1)]
}

const shape: KeptShape<AccountSpecificGrant> = {
  read: readGrant,
  keyOf: (grant) => keyOf(grant.principal, grant.origin),
  // A record that says a principal and a site names them; one whose text holds a line break names nothing, since no grant is kept under it.
  nameOf: (value) => isRecord(value) && typeof value['principal'] === 'string' && typeof value['origin'] === 'string' && !value['principal'].includes('\n') && !value['origin'].includes('\n') ? keyOf(value['principal'], value['origin']) : undefined,
  known: new Set(['principal', 'origin', 'declarationHash', 'account', 'givenUnder', 'givenAt']),
  fingerprintOf: (grant) => grant.declarationHash,
  write: (grant) => JSON.stringify(stored(grant)),
  limit: { max: MAX_ACCOUNT_SPECIFIC_GRANTS, keep: 'last' }
}

export interface AccountSpecificGrantsOptions {
  /** Told, for a report, when records are kept that this build cannot read and when the file is left as it is. The words are fixed, `detail` reaches the log only. */
  readonly noteProblem?: (problem: StoreProblem) => void
  /** The clock a grant's time is read from. */
  readonly now?: () => number
  /** Whether a Delete or Clear data written down spares the grants of `principal`: a record this build cannot read holds it. Judged when the forget is made, not when it was written down; a switch-off and a removal are never spared. */
  readonly keeps?: (principal: string) => boolean
}

export function createAccountSpecificGrants (filePath: string | null, options: AccountSpecificGrantsOptions = {}): AccountSpecificGrants {
  /** Insertion order is write order, so the first key is the grant written longest ago. */
  const held = new Map<string, AccountSpecificGrant>()
  const declines = new Set<string>()
  const listeners = new Set<(origin: string) => void>()
  let loaded = false
  /** Where the records this build cannot read stand among the ones it can, and the keys of the file it does not know. */
  let layout: KeptLayout = NO_KEPT
  /** A file is there that this build cannot use as a whole, or could not copy: nothing is written over it, and the grants hold for this run. Only bytes that are not JSON, copied and read back, start the store over. */
  let blocked = false
  const writer = filePath === null ? null : new DebouncedWriter(async () => { writeNow() })
  const now = options.now ?? Date.now
  /** The forgets written down while the file could not be used; none in a private session, whose grants are in memory. */
  const owed = filePath === null ? undefined : createAccountSpecificOwed(filePath, (message) => { console.warn(message) })

  const changed = (origins: Iterable<string>): void => { for (const origin of new Set(origins)) for (const listener of [...listeners]) listener(origin) }

  function writeNow (): void {
    if (filePath === null) return
    load()
    if (blocked) {
      console.warn('[orivon] the Account (specific) grants file is not one this build can use as it is, so nothing is written over it and the grants hold for this run only')
      return
    }
    try {
      mkdirSync(dirname(filePath), { recursive: true })
      const remembered = [...held.values()].filter((grant) => grant.duration === 'remembered')
      const composed = composeKept(shape, remembered, layout)
      const top = layout.top === '' ? '' : `,${layout.top}`
      writeFileAtomic(filePath, `{"version":${String(FILE_VERSION)},"grants":[${composed.parts.join(',')}]${top}}`)
      layout = composed.layout
    } catch (error) {
      console.error('[orivon] failed to persist the Account (specific) grants:', error)
      throw error
    }
  }

  /** Reads the file on first use. A file that is missing starts the store empty, and so does one whose bytes are not JSON once they are copied beside it and read back; any other file that cannot be used is copied too and left as it is. */
  function load (): void {
    if (loaded) return
    loaded = true
    if (filePath === null) return
    const read = readStoredFile(filePath, FILE_VERSION, (message) => { console.warn(message) }, { list: 'grants', ownNote: true })
    blocked = mustLeave(read) || isStoredFileBlocked(filePath)
    if (read.kind !== 'read') {
      noteStore(WORDS, read, 0, basename(filePath))
      // A file that is not there keeps the list: the grants a file put back later holds are still the ones it was written down for, and the time spares those given since.
      if (!blocked && read.kind !== 'absent') dropOwed('the file was started over, with a copy of the old one kept')
      return
    }
    const scanned = scanKept(shape, writtenList(read.file['grants'] as unknown[], read.text, 'grants'), unknownMembers(undefined, read.text, FILE_KEYS))
    layout = scanned.layout
    for (const grant of scanned.records) held.set(keyOf(grant.principal, grant.origin), grant)
    if (layout.kept.length > 0) {
      console.warn(`[orivon] ${String(layout.kept.length)} Account (specific) grant records this build cannot read or keeps beside a newer one are kept as the file has them`)
      options.noteProblem?.({ summary: 'The file of Account (specific) grants has records that this version of Orivon does not use. They are kept as they are and grant nothing.', code: 'account-specific-kept', detail: `${String(layout.kept.length)} records` })
    }
    if (!blocked) payOwed()
  }

  /** A forget the file being left as it is keeps from being made, written down for the first start that can use it. False when it could not be written down. */
  function oweForget (what: Forget): boolean {
    const written = owed?.owe(what, now()) === true
    options.noteProblem?.(written ? { summary: ACCOUNT_SPECIFIC_OWED_NOTE, code: 'account-specific-owed', detail: ACCOUNT_SPECIFIC_OWED_DETAIL } : { summary: ACCOUNT_SPECIFIC_OWED_FAILED_NOTE, code: 'account-specific-owed-failed', detail: ACCOUNT_SPECIFIC_OWED_FILE })
    return written
  }

  /** A Delete or Clear data over a file left as it is: written down, and thrown so that whoever asked says it did not finish. */
  function refuseWhileBlocked (what: Forget): void {
    if (!blocked) return
    const written = oweForget(what)
    const why = `the file that keeps the Account (specific) grants cannot be changed safely, so this was ${written ? 'written down, and is made at the first start that can read the file' : 'not forgotten, and could not be written down either'}`
    throw written ? new ForgetOwed(why) : new Error(why)
  }

  /** A switch or the removal of a record over a file left as it is: written down, and the person's say holds for this run all the same. */
  function oweWhileBlocked (what: Forget): void {
    if (blocked) oweForget(what)
  }

  /**
   * Makes a forget written down: the grants of what it names given at or before its time go, as do the records of the file this build cannot read that name them, and the file is written at once.
   * Only a Delete and Clear data spare an integration that stays in the browser (`keeps`); a switch-off and a removal are the person's say on that grant or principal, whatever is kept now.
   */
  function make (what: Owed): void {
    const sparing = what.kind === 'site' || what.kind === 'every-site'
    const spared = (principal: string): boolean => sparing && options.keeps?.(principal) === true
    const gone = remove(
      (grant) => (grant.givenAt ?? 0) <= what.at && takes(what, grant.principal, grant.origin) && !spared(grant.principal),
      (principal, origin) => takes(what, principal, origin) && !spared(principal)
    )
    if (gone.grants + gone.records > 0) writeNow()
  }

  function payOwed (): void {
    if (owed === undefined) return
    const paid = owed.pay(make)
    if (paid.made > 0) console.warn(`[orivon] ${String(paid.made)} written down forgets of the Account (specific) grants made`)
    noteUnpaid(paid, ACCOUNT_SPECIFIC_OWED_WORDS, ACCOUNT_SPECIFIC_UNFINISHED_SENTENCE)
  }

  /** The store starts without the file the forgets written down were to take grants out of, and a grant given from now on is not theirs to take back. */
  function dropOwed (why: string): void {
    const { dropped, left } = owed?.clear() ?? { dropped: 0, left: 0 }
    if (left !== 0) {
      console.warn(`[orivon] ${left === undefined ? 'Some' : String(left)} written down forgets of the Account (specific) grants could not be taken off the list, so they are tried at the next start and take nothing given since`)
      options.noteProblem?.({ summary: ACCOUNT_SPECIFIC_OWED_UNPAID_NOTE, code: 'account-specific-owed-unpaid', detail: `${left === undefined ? 'an unknown number' : String(left)} could not be taken off the list: ${why}` })
    }
    if (dropped === 0) return
    console.warn(`[orivon] ${String(dropped)} written down forgets of the Account (specific) grants dropped: ${why}`)
    options.noteProblem?.({ summary: ACCOUNT_SPECIFIC_OWED_DROPPED_NOTE, code: 'account-specific-owed-dropped', detail: `${String(dropped)} dropped: ${why}` })
  }

  function trim (): void {
    for (const key of held.keys()) {
      if (held.size <= MAX_ACCOUNT_SPECIFIC_GRANTS) break
      held.delete(key)
    }
  }

  /**
   * Drops every grant `drop` names, and with them the records of the file that this build reads and keeps all the same (one that repeats a grant, one past
   * the limit) and the records it cannot read that name the same principal and site (`byName`): left there, the next start would read them as live, and a newer
   * build would find the grant the person took back. The file is rewritten only when a remembered grant or such a record went. Returns how many grants of the
   * store went, and how many records of the file.
   */
  function remove (drop: (grant: AccountSpecificGrant) => boolean, byName: (principal: string, origin: string) => boolean = () => false): { readonly grants: number, readonly records: number } {
    load()
    let count = 0
    let wrote = false
    const origins: string[] = []
    for (const [key, grant] of [...held]) {
      if (!drop(grant)) continue
      held.delete(key)
      origins.push(grant.origin)
      count += 1
      if (grant.duration === 'remembered') wrote = true
    }
    const taken = dropKept<AccountSpecificGrant>(layout, drop, (name) => byName(...partsOf(name)))
    if (taken.dropped > 0) {
      layout = taken.layout
      wrote = true
    }
    if (wrote) writer?.schedule()
    if (count > 0) changed(origins)
    return { grants: count, records: taken.dropped }
  }

  return {
    persistent: filePath !== null,

    get (principal, origin, declarationHash) {
      load()
      const found = held.get(keyOf(principal, origin))
      if (found === undefined) return undefined
      if (found.declarationHash === declarationHash) return found
      remove((each) => each.principal === principal && each.origin === origin, (p, o) => p === principal && o === origin)
      return undefined
    },

    grant (grant) {
      load()
      const kept = readGrant({ ...grant, duration: undefined })
      if (kept === undefined) return false
      // The records of the file for this caller and site, readable or not, are replaced by the grant the person gives: left beside it, a start would read one as a repeat of it.
      const replaced = dropKept<AccountSpecificGrant>(layout, (each) => each.principal === grant.principal && each.origin === grant.origin, (name) => name === keyOf(grant.principal, grant.origin))
      layout = replaced.layout
      if (replaced.dropped > 0 && grant.duration === 'this-time') writer?.schedule()
      held.delete(keyOf(grant.principal, grant.origin))
      held.set(keyOf(grant.principal, grant.origin), { ...kept, duration: grant.duration, givenAt: kept.givenAt ?? now() })
      declines.delete(keyOf(grant.principal, grant.origin))
      trim()
      if (grant.duration === 'remembered') writer?.schedule()
      changed([grant.origin])
      return true
    },

    revoke (principal, origin) {
      const gone = remove((grant) => grant.principal === principal && grant.origin === origin, (p, o) => p === principal && o === origin)
      // A switch is of a grant the person was shown, which the run holds; the file, left as it is, may hold an older one of the same.
      if (gone.grants + gone.records > 0) oweWhileBlocked({ kind: 'grant', principal, origin })
      return gone.grants + gone.records > 0
    },

    ofOrigin (origin) {
      load()
      return [...held.values()].filter((grant) => grant.origin === origin)
    },

    all () {
      load()
      return [...held.values()]
    },

    endVisit (principal) {
      for (const key of [...declines]) if (key.startsWith(`${principal}\n`)) declines.delete(key)
      remove((grant) => grant.principal === principal && grant.duration === 'this-time')
    },

    dropPrincipal (principal) {
      for (const key of [...declines]) if (key.startsWith(`${principal}\n`)) declines.delete(key)
      // A sweep that runs by itself spares what it cannot read: only the person's switch, Delete and Clear data take those records.
      remove((grant) => grant.principal === principal)
    },

    forgetPrincipal (principal) {
      for (const key of [...declines]) if (key.startsWith(`${principal}\n`)) declines.delete(key)
      remove((grant) => grant.principal === principal, (named) => named === principal)
      oweWhileBlocked({ kind: 'principal', principal })
    },

    unreadPrincipalsOf (origin) {
      load()
      return layout.kept.flatMap((each) => {
        if (each.record !== undefined || each.name === undefined) return []
        const [principal, site] = partsOf(each.name)
        return site === origin ? [principal] : []
      })
    },

    unreadSites () {
      load()
      return [...new Set(layout.kept.flatMap((each) => each.record === undefined && each.name !== undefined ? [partsOf(each.name)[1]] : []))]
    },

    forgetOrigin (origin, keeps) {
      for (const key of [...declines]) if (key.endsWith(`\n${origin}`) && keeps?.(key.slice(0, key.lastIndexOf('\n'))) !== true) declines.delete(key)
      const count = remove((grant) => grant.origin === origin && keeps?.(grant.principal) !== true, (principal, site) => site === origin && keeps?.(principal) !== true).grants
      refuseWhileBlocked({ kind: 'site', origin })
      return count
    },

    forgetAll (keeps) {
      for (const key of [...declines]) if (keeps?.(key.slice(0, key.lastIndexOf('\n'))) !== true) declines.delete(key)
      const count = remove((grant) => keeps?.(grant.principal) !== true, (principal) => keeps?.(principal) !== true).grants
      refuseWhileBlocked({ kind: 'every-site' })
      return count
    },

    decline (principal, origin) {
      declines.add(keyOf(principal, origin))
    },

    declined: (principal, origin) => declines.has(keyOf(principal, origin)),

    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },

    flush: async () => { await writer?.flush() }
  }
}
